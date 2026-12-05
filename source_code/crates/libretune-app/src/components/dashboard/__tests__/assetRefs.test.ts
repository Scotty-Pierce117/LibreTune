import { describe, expect, it } from 'vitest';
import type { GaugeFile } from '@libretune/gauge-core';
import { assetIds, removeAsset, renameAsset } from '../assetRefs';

/** A lamp gauge whose four asset reference fields all point at real images. */
function lampGauge(): GaugeFile {
  return {
    schema_version: 2,
    id: '01HZZZZZZZZZZZZZZZZZZZZZZ',
    name: 'OIL',
    data: {
      channel: 'oilPressureWarning',
      fallbacks: [],
      units: '',
      range: { min: 0, max: 1 },
      warn: null,
      crit: null,
      low_warn: null,
      low_crit: null,
      on_when: { op: 'truthy' },
      digits: 0,
      peak_hold: null,
      enabled_condition: null,
    },
    renderer: { id: 'led' },
    style: {
      lamp: { on_image: 'lamp-on', off_image: 'lamp-off' },
      face: { image: 'face' },
      needle: { image: 'lamp-off' },
    },
    assets: {
      fonts: [],
      images: [
        { id: 'lamp-on', kind: 'svg', data: 'PHN2Zy8+' },
        { id: 'lamp-off', kind: 'svg', data: 'PHN2Zy8+' },
        { id: 'face', kind: 'png', data: 'iVBORw0KGgo=' },
      ],
    },
  };
}

describe('renameAsset', () => {
  it('remaps the lit-state reference in lamp.on_image only', () => {
    const before = lampGauge();
    const { gauge, error } = renameAsset(before, 'lamp-on', 'lit');

    expect(error).toBeNull();
    expect(gauge.style?.lamp?.on_image).toBe('lit');
    // The other fields point at other assets and must not move.
    expect(gauge.style?.lamp?.off_image).toBe('lamp-off');
    expect(gauge.style?.face?.image).toBe('face');
    expect(gauge.style?.needle?.image).toBe('lamp-off');
    expect(assetIds(gauge)).toEqual(['lit', 'lamp-off', 'face']);
  });

  it('remaps the unlit-state reference in lamp.off_image and needle.image', () => {
    const { gauge, error } = renameAsset(lampGauge(), 'lamp-off', 'unlit');

    expect(error).toBeNull();
    expect(gauge.style?.lamp?.off_image).toBe('unlit');
    expect(gauge.style?.needle?.image).toBe('unlit');
    expect(gauge.style?.lamp?.on_image).toBe('lamp-on');
    expect(gauge.style?.face?.image).toBe('face');
    expect(assetIds(gauge)).toEqual(['lamp-on', 'unlit', 'face']);
  });

  it('remaps the face reference in style.face.image only', () => {
    const { gauge, error } = renameAsset(lampGauge(), 'face', 'dial-face');

    expect(error).toBeNull();
    expect(gauge.style?.face?.image).toBe('dial-face');
    expect(gauge.style?.lamp?.on_image).toBe('lamp-on');
    expect(gauge.style?.needle?.image).toBe('lamp-off');
    expect(assetIds(gauge)).toEqual(['lamp-on', 'lamp-off', 'dial-face']);
  });

  it('remaps every field that happens to share one asset', () => {
    const source = lampGauge();
    source.style = {
      ...source.style,
      lamp: { on_image: 'face', off_image: null },
      needle: { image: 'face' },
    };
    const { gauge, error } = renameAsset(source, 'face', 'shared');

    expect(error).toBeNull();
    expect(gauge.style?.face?.image).toBe('shared');
    expect(gauge.style?.lamp?.on_image).toBe('shared');
    expect(gauge.style?.needle?.image).toBe('shared');
    expect(gauge.style?.lamp?.off_image).toBeNull();
  });

  it('leaves the document untouched when the new id is taken', () => {
    const before = lampGauge();
    const { gauge, error } = renameAsset(before, 'face', 'lamp-on');

    expect(error).toMatch(/already used/);
    expect(gauge).toBe(before);
    expect(gauge.style?.lamp?.on_image).toBe('lamp-on');
    expect(assetIds(gauge)).toEqual(['lamp-on', 'lamp-off', 'face']);
  });

  it('refuses a blank id', () => {
    const before = lampGauge();
    const { gauge, error } = renameAsset(before, 'lamp-on', '   ');

    expect(error).toMatch(/must not be empty/);
    expect(gauge).toBe(before);
  });

  it('refuses to rename an asset that is not embedded', () => {
    const before = lampGauge();
    const { gauge, error } = renameAsset(before, 'ghost', 'spectre');

    expect(error).toMatch(/No asset named/);
    expect(gauge).toBe(before);
  });

  it('is a no-op when the id does not change', () => {
    const before = lampGauge();
    const { gauge, error } = renameAsset(before, 'lamp-on', 'lamp-on');

    expect(error).toBeNull();
    expect(gauge).toBe(before);
  });

  it('trims the new id and does not mutate the input', () => {
    const before = lampGauge();
    const { gauge } = renameAsset(before, 'lamp-on', '  lit  ');

    expect(assetIds(gauge)).toEqual(['lit', 'lamp-off', 'face']);
    expect(assetIds(before)).toEqual(['lamp-on', 'lamp-off', 'face']);
    expect(before.style?.lamp?.on_image).toBe('lamp-on');
  });
});

describe('removeAsset', () => {
  it('drops the image and clears every reference to it', () => {
    const before = lampGauge();
    const gauge = removeAsset(before, 'lamp-on');

    expect(assetIds(gauge)).toEqual(['lamp-off', 'face']);
    expect(gauge.style?.lamp?.on_image).toBeNull();
    // References to other assets survive.
    expect(gauge.style?.lamp?.off_image).toBe('lamp-off');
    expect(gauge.style?.needle?.image).toBe('lamp-off');
    expect(gauge.style?.face?.image).toBe('face');
  });

  it('clears the unlit state without touching the lit one', () => {
    const gauge = removeAsset(lampGauge(), 'lamp-off');

    expect(assetIds(gauge)).toEqual(['lamp-on', 'face']);
    expect(gauge.style?.lamp?.off_image).toBeNull();
    expect(gauge.style?.needle?.image).toBeNull();
    expect(gauge.style?.lamp?.on_image).toBe('lamp-on');
  });

  it('leaves unrelated references alone and does not mutate the input', () => {
    const before = lampGauge();
    const gauge = removeAsset(before, 'face');

    expect(assetIds(gauge)).toEqual(['lamp-on', 'lamp-off']);
    expect(gauge.style?.lamp?.on_image).toBe('lamp-on');
    expect(gauge.style?.needle?.image).toBe('lamp-off');
    expect(gauge.style?.face?.image).toBeNull();
    expect(before.style?.face?.image).toBe('face');
  });

  it('drops the image even when the gauge has no style to remap', () => {
    const bare: GaugeFile = { ...lampGauge(), style: undefined };
    const gauge = removeAsset(bare, 'lamp-on');

    expect(assetIds(gauge)).toEqual(['lamp-off', 'face']);
    expect(gauge.style).toBeUndefined();
  });
});
