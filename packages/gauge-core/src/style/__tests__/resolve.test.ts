import { describe, it, expect } from 'vitest';
import { resolveGauge, resolveMotion, resolveStyle } from '../resolve';
import { FAMILY_STYLE_DEFAULTS, familyOfRenderer } from '../families';
import { BUILTIN_RENDERERS } from '../../generated/constants';
import type { GaugeFile } from '../../generated/GaugeFile';
import type { MotionSpec } from '../../generated/MotionSpec';

function gauge(over: Partial<GaugeFile> = {}): GaugeFile {
  return {
    schema_version: 2,
    id: '01J8DASHRPM000000000000000',
    name: 'RPM',
    data: { channel: 'rpm', range: { min: 0, max: 8000 } },
    renderer: { id: 'analog-dial' },
    ...over,
  };
}

const motion = (over: MotionSpec): MotionSpec => over;

describe('family mapping', () => {
  it('maps every built-in renderer to a family', () => {
    for (const id of BUILTIN_RENDERERS) {
      expect(['circular', 'bars', 'readout', 'timeseries', 'indicator']).toContain(
        familyOfRenderer(id),
      );
    }
  });

  it('falls back to circular for unknown (custom) renderer ids', () => {
    expect(familyOfRenderer('my-custom-dial')).toBe('circular');
  });
});

describe('dial clocking cascade', () => {
  it('stays renderer-owned when no layer sets it', () => {
    const { style, provenance } = resolveStyle({ gauge: gauge() });
    expect(style.dial).toEqual({ startDeg: null, sweepDeg: null });
    expect(provenance['dial.start_deg']).toBeUndefined();
  });

  it('takes the gauge values and records provenance', () => {
    const { style, provenance } = resolveStyle({
      gauge: gauge({ style: { dial: { start_deg: 210, sweep_deg: 300 } } }),
    });
    expect(style.dial).toEqual({ startDeg: 210, sweepDeg: 300 });
    expect(provenance['dial.start_deg']).toBe('gauge');
    expect(provenance['dial.sweep_deg']).toBe('gauge');
  });

  it('fills a missing field from the layer below, not the renderer', () => {
    const { style, provenance } = resolveStyle({
      gauge: gauge({ style: { dial: { start_deg: 200 } } }),
      dashboardDefaults: { style: { dial: { sweep_deg: 240 } } },
    });
    expect(style.dial).toEqual({ startDeg: 200, sweepDeg: 240 });
    expect(provenance['dial.sweep_deg']).toBe('dashboard');
  });
});

describe('motion cascade', () => {
  it('uses the circular family default when the gauge specifies nothing', () => {
    const { motion: m, provenance } = resolveMotion({ gauge: gauge() });
    expect(m.model).toBe('spring');
    expect(m.stiffness).toBe(300);
    expect(m.dampingRatio).toBe(0.9);
    expect(m.elements.value.model).toBe('instant');
    expect(provenance).toEqual({});
  });

  it('gives bars an EMA + slew default and readouts an instant one', () => {
    const bar = resolveMotion({ gauge: gauge({ renderer: { id: 'h-bar' } }) }).motion;
    expect(bar.model).toBe('ema');
    expect(bar.tauMs).toBe(80);
    expect(bar.maxSlew).toBe(3);

    const readout = resolveMotion({ gauge: gauge({ renderer: { id: 'digital-readout' } }) }).motion;
    expect(readout.model).toBe('instant');
    expect(readout.spike.enabled).toBe(false);
  });

  it('layers app and dashboard defaults beneath the gauge, recording provenance', () => {
    const input = {
      gauge: gauge({ motion: motion({ model: 'ema' }) }),
      appDefaults: { motion: motion({ tau_ms: 40 }) },
      dashboardDefaults: { motion: motion({ tau_ms: 90, deadband: 0.01 }) },
    };
    const { motion: m, provenance } = resolveMotion(input);
    expect(m.model).toBe('ema'); // gauge wins over family spring
    expect(m.tauMs).toBe(90); // dashboard beats app
    expect(m.deadband).toBe(0.01);
    expect(provenance['model']).toBe('gauge');
    expect(provenance['tau_ms']).toBe('dashboard');
    expect(provenance['deadband']).toBe('dashboard');
  });

  it('applies the instance override last', () => {
    const { motion: m, provenance } = resolveMotion({
      gauge: gauge({ motion: motion({ model: 'spring', stiffness: 300 }) }),
      instance: { motion_overrides: motion({ model: 'instant' }) },
    });
    expect(m.model).toBe('instant');
    expect(provenance['model']).toBe('instance');
  });

  it('folds a named preset beneath the gauge fields, above dashboard defaults', () => {
    const { motion: m, provenance } = resolveMotion({
      gauge: gauge({ motion: motion({ preset: 'racing', stiffness: 300 }) }),
      dashboardDefaults: { motion: motion({ stiffness: 90, damping_ratio: 1 }) },
    });
    // Preset beats the dashboard default; explicit gauge field beats the preset.
    expect(m.stiffness).toBe(300);
    expect(m.dampingRatio).toBe(0.55);
    expect(provenance['stiffness']).toBe('gauge');
    expect(provenance['damping_ratio']).toBe('preset');
  });

  it('warns about an unknown preset and falls back to the family default', () => {
    const result = resolveMotion({ gauge: gauge({ motion: motion({ preset: 'anlaog' }) }) });
    expect(result.motion.stiffness).toBe(300); // family default
    expect(result.diagnostics).toHaveLength(1);
    expect(result.diagnostics[0].code).toBe('unknown_preset');
    expect(result.diagnostics[0].message).toContain('anlaog');
  });

  it('accepts user-defined presets through the resolver', () => {
    const result = resolveMotion({
      gauge: gauge({ motion: motion({ preset: 'my-heavy' }) }),
      presetResolver: (id) => (id === 'my-heavy' ? { model: 'spring', stiffness: 42 } : undefined),
    });
    expect(result.motion.stiffness).toBe(42);
    expect(result.diagnostics).toHaveLength(0);
  });

  it('resolves element overrides by inheriting the parent values', () => {
    const { motion: m } = resolveMotion({
      gauge: gauge({
        motion: motion({ model: 'spring', stiffness: 300, elements: { value: { model: 'instant' } } }),
      }),
    });
    expect(m.elements.value.model).toBe('instant');
    // Inherited from the parent even though the element only set the model.
    expect(m.elements.value.stiffness).toBe(300);
    // Untouched slots inherit the parent entirely.
    expect(m.elements.needle.model).toBe('spring');
    expect(m.elements.bar.stiffness).toBe(300);
  });

  it('warns on an invalid model string instead of throwing', () => {
    const result = resolveMotion({
      gauge: gauge({ motion: motion({ model: 'bouncy' as never }) }),
    });
    expect(result.diagnostics.some((d) => d.code === 'unknown_model')).toBe(true);
    expect(result.motion.model).toBe('spring'); // family default preserved
  });
});

describe('style cascade', () => {
  it('returns family defaults with empty provenance when nothing is set', () => {
    const { style, provenance } = resolveStyle({ gauge: gauge() });
    expect(style).toEqual(FAMILY_STYLE_DEFAULTS.circular);
    expect(provenance).toEqual({});
  });

  it('applies the gauge layer over dashboard and app layers', () => {
    const { style, provenance } = resolveStyle({
      gauge: gauge({
        style: { palette: { needle: '#ff2d55' }, face: { material: 'matte' } },
      }),
      dashboardDefaults: {
        style: { palette: { needle: '#00ff00', face: '#101010' } },
      },
      appDefaults: { style: { palette: { trim: '#ffffff' } } },
    });
    expect(style.palette.needle).toBe('#ff2d55'); // gauge wins
    expect(style.palette.face).toBe('#101010'); // dashboard, not app
    expect(style.palette.trim).toBe('#ffffff'); // app
    expect(style.face.material).toBe('matte');
    expect(provenance['palette.needle']).toBe('gauge');
    expect(provenance['palette.face']).toBe('dashboard');
    expect(provenance['palette.trim']).toBe('app');
    expect(provenance['face.material']).toBe('gauge');
  });

  it('projects snake_case token fields to the resolved camelCase model', () => {
    const { style } = resolveStyle({
      gauge: gauge({
        style: {
          ticks: { minor_per_major: 2, skip_small: false },
          readout: { plate_radius: 0.3, unit_inline: false },
          needle: { hub_radius: 0.12, glow: 0 },
        },
      }),
    });
    expect(style.ticks.minorPerMajor).toBe(2);
    expect(style.ticks.skipSmall).toBe(false);
    expect(style.readout.plateRadius).toBe(0.3);
    expect(style.readout.unitInline).toBe(false);
    expect(style.needle.hubRadius).toBe(0.12);
    expect(style.needle.glow).toBe(0);
  });

  it('applies the instance style override last', () => {
    const { style, provenance } = resolveStyle({
      gauge: gauge({ style: { palette: { needle: '#111111' } } }),
      instance: { style_overrides: { palette: { needle: '#222222' } } },
    });
    expect(style.palette.needle).toBe('#222222');
    expect(provenance['palette.needle']).toBe('instance');
  });
});

describe('resolveGauge', () => {
  it('returns style, motion, provenance and diagnostics together', () => {
    const r = resolveGauge({
      gauge: gauge({
        style: { palette: { needle: '#abcdef' } },
        motion: motion({ preset: 'smooth' }),
      }),
    });
    expect(r.style.palette.needle).toBe('#abcdef');
    expect(r.motion.model).toBe('ema');
    expect(r.motion.tauMs).toBe(160); // smooth preset
    expect(r.styleProvenance['palette.needle']).toBe('gauge');
    expect(r.motionProvenance['model']).toBe('preset');
    expect(r.diagnostics).toEqual([]);
  });
});
