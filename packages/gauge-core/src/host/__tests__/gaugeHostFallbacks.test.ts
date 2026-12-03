/**
 * `GaugeHost` — channel binding and `data.fallbacks`.
 *
 * `GaugeData.fallbacks` existed in the v2 schema (and was documented as
 * "alternate channel names accepted at bind time") but nothing read it, so
 * gauges authored for one ECU vocabulary never bound on another. These tests
 * pin the resolution order: valueProvider → instance override (authoritative)
 * → primary channel → fallbacks in order.
 */
import { describe, it, expect } from 'vitest';
import { GaugeHost, type ChannelSource, type GaugeCanvasLike } from '../gaugeHost';
import { createRecordingContext, type RecordingContext } from '../../golden/recordingContext';
import type { GaugeFile } from '../../generated/GaugeFile';
import type { GaugeInstance } from '../../generated/GaugeInstance';

function stubCanvas(): GaugeCanvasLike & { rec: RecordingContext } {
  const rec = createRecordingContext();
  return { width: 0, height: 0, getContext: () => rec.ctx, rec };
}

function gauge(fallbacks: string[]): GaugeFile {
  return {
    schema_version: 2,
    id: '01J8DASHFALLBACK0000000000',
    name: 'Coolant',
    data: {
      channel: 'coolant',
      fallbacks,
      units: '°C',
      range: { min: 0, max: 130 },
      warn: null,
      crit: null,
      low_warn: null,
      low_crit: null,
      digits: 0,
      peak_hold: null,
      enabled_condition: null,
    },
    renderer: { id: 'analog-dial' },
  };
}

function channelSource(values: Record<string, number | undefined>): ChannelSource {
  return {
    getValue: (channel: string) => {
      if (channel in values) return values[channel];
      const lower = channel.toLowerCase();
      for (const key of Object.keys(values)) {
        if (key.toLowerCase() === lower) return values[key];
      }
      return undefined;
    },
  };
}

/** `readRaw` is the binding seam; the motion layer would smooth the result. */
function readRaw(host: GaugeHost): number | undefined {
  return (host as unknown as { readRaw(): number | undefined }).readRaw();
}

function hostWith(
  values: Record<string, number | undefined>,
  fallbacks: string[] = ['clt', 'CLT'],
  instance: Pick<GaugeInstance, 'style_overrides' | 'motion_overrides' | 'channel_override'> | null = null,
): GaugeHost {
  return new GaugeHost({
    canvas: stubCanvas(),
    gauge: gauge(fallbacks),
    channelSource: channelSource(values),
    instance,
  });
}

describe('GaugeHost — channel fallbacks', () => {
  it('reads the primary channel when it is present', () => {
    const host = hostWith({ coolant: 88, clt: 12 });
    expect(readRaw(host)).toBe(88);
  });

  it('falls through to the fallbacks in declaration order', () => {
    expect(readRaw(hostWith({ clt: 71 }))).toBe(71);
    expect(readRaw(hostWith({ CLT: 64 }))).toBe(64);
    expect(readRaw(hostWith({ clt: 71, CLT: 64 }))).toBe(71);
  });

  it('returns undefined when nothing binds', () => {
    expect(readRaw(hostWith({ rpm: 900 }))).toBeUndefined();
  });

  it('treats a per-instance channel_override as authoritative (no fallbacks)', () => {
    const host = hostWith(
      { clt: 71 },
      ['clt', 'CLT'],
      { style_overrides: null, motion_overrides: null, channel_override: 'iat' },
    );
    expect(readRaw(host)).toBeUndefined();
  });

  it('still prefers the valueProvider (designer preview) over every channel', () => {
    const host = new GaugeHost({
      canvas: stubCanvas(),
      gauge: gauge(['clt']),
      channelSource: channelSource({ coolant: 88, clt: 71 }),
      valueProvider: () => 42,
    });
    expect(readRaw(host)).toBe(42);
  });
});
