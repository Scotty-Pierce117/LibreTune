import { describe, it, expect } from 'vitest';
import { previewValue, previewChannels } from '../previewValues';

describe('previewValue', () => {
  it('returns a plausible value for a known channel', () => {
    const rpm = previewValue('rpm', 0);
    expect(rpm).toBeGreaterThan(4000);
    expect(rpm).toBeLessThan(5000);
  });

  it('is case- and whitespace-insensitive', () => {
    expect(previewValue('  RPM ', 0)).toBe(previewValue('rpm', 0));
  });

  it('returns undefined for channels it cannot synthesise', () => {
    expect(previewValue('veCurr1', 0)).toBeUndefined();
  });

  it('wobbles gently rather than jumping', () => {
    const a = previewValue('batteryVoltage', 0)!;
    const b = previewValue('batteryVoltage', 700)!;
    expect(Math.abs(b - a) / a).toBeLessThan(0.03);
  });

  it('covers the channels the LibreTech dash binds', () => {
    for (const channel of ['rpm', 'map', 'coolant', 'mat', 'tps', 'advance']) {
      expect(previewChannels()).toContain(channel);
      expect(previewValue(channel, 0)).toBeTypeOf('number');
    }
  });
});
