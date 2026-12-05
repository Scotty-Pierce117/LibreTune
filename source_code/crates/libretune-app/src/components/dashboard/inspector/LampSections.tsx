/**
 * Lamp, indicator and asset sections of the gauge inspector.
 *
 * These are the pieces that make an LED an *element* rather than a picture:
 * which image is drawn in each state, what lights it, and whether it blinks.
 * The asset list is the same one the renderer resolves ids against, so an id
 * picked here is guaranteed to exist in the file (the validator checks it
 * again on save).
 */

import { useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import type {
  BlinkSpec,
  GaugeFile,
  ImageAsset,
  ImageFit,
  LampStyle,
  MotionSpec,
  OnWhen,
  OnWhenOp,
  StyleTokens,
} from '@libretune/gauge-core';
import { NumberField, Section, SelectField, TextField, ToggleField } from './fields';
import { removeAsset, renameAsset } from '../assetRefs';

function patchStyle(g: GaugeFile, section: keyof StyleTokens, patch: Record<string, unknown>): GaugeFile {
  const style = (g.style ?? {}) as Record<string, Record<string, unknown> | undefined>;
  return {
    ...g,
    style: { ...style, [section]: { ...(style[section] ?? {}), ...patch } } as StyleTokens,
  };
}

function patchData(g: GaugeFile, patch: Record<string, unknown>): GaugeFile {
  return { ...g, data: { ...g.data, ...patch } as GaugeFile['data'] };
}

function patchMotion(g: GaugeFile, patch: Record<string, unknown>): GaugeFile {
  return { ...g, motion: { ...(g.motion ?? {}), ...patch } as MotionSpec };
}

/** True for the renderer that reads lamp tokens. */
export function isLampGauge(gauge: GaugeFile): boolean {
  return gauge.renderer.id === 'led';
}

// ---------------------------------------------------------------------------
// Assets
// ---------------------------------------------------------------------------

/** Human-readable byte size. */
function sizeLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Decoded byte length of an embedded base64 payload. */
function assetBytes(asset: ImageAsset): number {
  const padding = asset.data.endsWith('==') ? 2 : asset.data.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((asset.data.length * 3) / 4) - padding);
}

/** MIME type for a thumbnail preview (`svg` is not `image/svg`). */
function assetMime(asset: ImageAsset): string {
  return asset.kind === 'svg' ? 'image/svg+xml' : asset.kind === 'gif' ? 'image/gif' : 'image/png';
}

/**
 * Embedded artwork: import, rename, remove.
 *
 * Images live inside the gauge document, which is what makes one
 * `.ltgauge` portable. Import goes through the host because the webview
 * cannot read a file the user picked. Rename and remove also rewrite the
 * style fields that point at the asset — otherwise a lamp would quietly fall
 * back to its procedural lens (and the file would fail validation on save).
 */
export function AssetsSection({ gauge, onChange }: { gauge: GaugeFile; onChange: (g: GaugeFile) => void }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const images = gauge.assets?.images ?? [];

  const setImages = (next: ImageAsset[]) =>
    onChange({
      ...gauge,
      assets: { ...(gauge.assets ?? { fonts: [] }), images: next },
    });

  /** Rename one asset, carrying every reference to it along. */
  const rename = (from: string, to: string) => {
    const { gauge: next, error: refusal } = renameAsset(gauge, from, to);
    setError(refusal);
    if (!refusal) onChange(next);
  };

  /** Drop one asset and clear the references that pointed at it. */
  const remove = (id: string) => {
    setError(null);
    onChange(removeAsset(gauge, id));
  };

  const importAsset = async () => {
    setError(null);
    setBusy(true);
    try {
      const picked = await open({
        multiple: false,
        filters: [{ name: 'Image', extensions: ['png', 'gif', 'svg'] }],
      });
      if (typeof picked !== 'string') return;
      const base = picked.split(/[\\/]/).pop() ?? 'image';
      const id = base.replace(/\.[^.]+$/, '').toLowerCase().replace(/[^a-z0-9_-]+/g, '-');
      const imported = await invoke<{ id: string; kind: ImageAsset['kind']; data: string; bytes: number }>(
        'lt_read_image_asset',
        { path: picked, id },
      );
      // Names must be unique — the validator rejects duplicates, so suffix
      // rather than silently overwrite an existing asset.
      let unique = imported.id || 'image';
      let n = 2;
      while (images.some((a) => a.id === unique)) unique = `${imported.id}-${n++}`;
      setImages([
        ...images,
        { id: unique, kind: imported.kind, data: imported.data },
      ]);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Section title="Assets">
      <p className="insp-hint">
        Images are embedded in the gauge file, so a gauge stays portable on
        its own. PNG, GIF or inline SVG; SVG must be self-contained.
      </p>
      {images.length === 0 && <p className="insp-hint">No artwork yet.</p>}
      {images.map((asset, index) => (
        <div key={`${asset.id}-${index}`} className="insp-asset-row">
          <img
            className="insp-asset-thumb"
            src={`data:${assetMime(asset)};base64,${asset.data}`}
            alt=""
          />
          <div className="insp-asset-meta">
            <TextField
              label="Asset id"
              value={asset.id}
              hint="Referenced by the lamp, face and needle image fields; renaming carries them along"
              onChange={(value) => rename(asset.id, value ?? '')}
            />
            <span className="insp-asset-size">
              {asset.kind.toUpperCase()} · {sizeLabel(assetBytes(asset))}
            </span>
          </div>
          <button
            type="button"
            className="insp-link"
            title="Remove asset and clear the lamp, face and needle references to it"
            onClick={() => remove(asset.id)}
          >
            remove
          </button>
        </div>
      ))}
      <button type="button" className="dashboard-btn" disabled={busy} onClick={() => void importAsset()}>
        {busy ? 'Importing…' : 'Import image…'}
      </button>
      {error && <p className="insp-error">{error}</p>}
    </Section>
  );
}

// ---------------------------------------------------------------------------
// Lamp artwork
// ---------------------------------------------------------------------------

/** On/off artwork and placement for an indicator lamp. */
export function LampSection({ gauge, onChange }: { gauge: GaugeFile; onChange: (g: GaugeFile) => void }) {
  const lamp = (gauge.style?.lamp ?? {}) as LampStyle;
  const set = (patch: Record<string, unknown>) => onChange(patchStyle(gauge, 'lamp', patch));
  const ids = (gauge.assets?.images ?? []).map((a) => a.id);
  const options = ids.map((id) => [id, id] as const);
  const textOnly = lamp.text_only ?? false;

  return (
    <Section title="Lamp">
      <p className="insp-hint">
        An LED is drawn from artwork — one image per state — swapped as the
        channel crosses its rule. With no artwork it falls back to the
        procedural lens, unless it is a text tell-tale.
      </p>
      <ToggleField
        label="Text only"
        hint="Draw the gauge name as the tell-tale; any on/off artwork is ignored"
        value={lamp.text_only ?? undefined}
        onChange={(v) => set({ text_only: v ?? null })}
      />
      {textOnly && (
        <p className="insp-hint">
          A two-word name is drawn on two lines (<em>MAINT REQ'D</em>). The
          text takes the palette's label colour and dims when the lamp is off.
        </p>
      )}
      {!textOnly &&
        (ids.length === 0 ? (
          <p className="insp-hint">
            Import artwork in <strong>Assets</strong> first, then pick the lit and
            unlit states here.
          </p>
        ) : (
          <>
            <SelectField
              label="On image"
              hint="Lit state"
              value={lamp.on_image ?? undefined}
              options={options}
              onChange={(v) => set({ on_image: v ?? null })}
            />
            <SelectField
              label="Off image"
              hint="Unlit state"
              value={lamp.off_image ?? undefined}
              options={options}
              onChange={(v) => set({ off_image: v ?? null })}
            />
          </>
        ))}
      <div className="insp-row">
        {!textOnly && (
          <SelectField
            label="Fit"
            value={(lamp.fit ?? undefined) as ImageFit | undefined}
            options={[
              ['contain', 'Contain'],
              ['cover', 'Cover'],
              ['fill', 'Fill'],
            ]}
            onChange={(v) => set({ fit: v ?? null })}
          />
        )}
        <NumberField
          label="Glow"
          hint={textOnly ? 'Halo around the lit text' : 'Halo around the lit state'}
          value={lamp.glow ?? null}
          step={0.05}
          min={0}
          max={1}
          onChange={(v) => set({ glow: v ?? null })}
        />
      </div>
      {!textOnly && (
        <div className="insp-row">
          <NumberField
            label="Off dim"
            hint="Applied only when the off state has no image of its own"
            value={lamp.off_dim ?? null}
            step={0.05}
            min={0}
            max={1}
            onChange={(v) => set({ off_dim: v ?? null })}
          />
          <ToggleField
            label="Label"
            hint="Draw the gauge name under the lamp"
            value={lamp.label ?? undefined}
            onChange={(v) => set({ label: v ?? null })}
          />
        </div>
      )}
      <ToggleField
        label="Value text"
        hint="Draw the live channel value under the lamp"
        value={lamp.value ?? undefined}
        onChange={(v) => set({ value: v ?? null })}
      />
    </Section>
  );
}

// ---------------------------------------------------------------------------
// On-when rule
// ---------------------------------------------------------------------------

const ON_WHEN_OPS: ReadonlyArray<readonly [OnWhenOp, string]> = [
  ['truthy', 'Non-zero'],
  ['gt', '> above'],
  ['gte', '≥ at or above'],
  ['lt', '< below'],
  ['lte', '≤ at or below'],
  ['eq', '= equal to'],
  ['neq', '≠ not equal to'],
];

/** What lights the lamp. */
export function IndicatorSection({ gauge, onChange }: { gauge: GaugeFile; onChange: (g: GaugeFile) => void }) {
  const rule = gauge.data.on_when ?? null;
  const setRule = (next: OnWhen | null) => onChange(patchData(gauge, { on_when: next }));

  return (
    <Section title="Indicator">
      <SelectField
        label="Lit when"
        hint="Leave on 'inherit' for the historical rule: lit above the range midpoint"
        value={rule?.op ?? undefined}
        options={ON_WHEN_OPS}
        onChange={(op) =>
          setRule(
            op
              ? { op, value: op === 'truthy' ? null : (rule?.value ?? 0.5), invert: rule?.invert ?? null }
              : null,
          )
        }
      />
      {rule && rule.op !== 'truthy' && (
        <NumberField
          label="Threshold"
          value={rule.value ?? null}
          step={0.1}
          onChange={(v) => setRule({ ...rule, value: v ?? null })}
        />
      )}
      {rule && (
        <ToggleField
          label="Invert"
          hint="A switch that reads 1 when healthy"
          value={rule.invert ?? undefined}
          onChange={(v) => setRule({ ...rule, invert: v ?? null })}
        />
      )}
      <p className="insp-hint">
        Evaluated against the raw channel value, so motion never delays a
        warning light. Jitter (Motion tab) acts as hysteresis on the flip.
      </p>
    </Section>
  );
}

// ---------------------------------------------------------------------------
// Blink
// ---------------------------------------------------------------------------

/** Flash the lit state (turn signals, alarms). */
export function BlinkSection({ gauge, onChange }: { gauge: GaugeFile; onChange: (g: GaugeFile) => void }) {
  const blink = (gauge.motion?.blink ?? null) as BlinkSpec | null;
  const set = (patch: Partial<BlinkSpec>) =>
    onChange(patchMotion(gauge, { blink: { ...(blink ?? {}), ...patch } }));

  return (
    <Section title="Blink">
      <ToggleField
        label="Blink while lit"
        value={blink?.enabled ?? undefined}
        onChange={(v) => set({ enabled: v ?? null })}
      />
      <div className="insp-row">
        <NumberField
          label="Period (ms)"
          hint="Full on+off cycle — 500 ms is 2 Hz"
          value={blink?.period_ms ?? null}
          step={50}
          min={1}
          onChange={(v) => set({ period_ms: v ?? null })}
        />
        <NumberField
          label="Duty"
          hint="Fraction of the cycle spent lit"
          value={blink?.duty ?? null}
          step={0.05}
          min={0.01}
          max={1}
          onChange={(v) => set({ duty: v ?? null })}
        />
      </div>
      <NumberField
        label="Phase (ms)"
        hint="Stagger lamps across a dashboard"
        value={blink?.phase_ms ?? null}
        step={50}
        min={0}
        onChange={(v) => set({ phase_ms: v ?? null })}
      />
    </Section>
  );
}
