/**
 * Compact form primitives for the gauge inspector.
 *
 * Every field accepts an "unset" value (undefined) and renders it as an
 * empty input whose placeholder reads "inherit" — a gauge that never set
 * a token is different from one that set it explicitly, and the inspector
 * must not collapse that distinction (the cascade depends on it).
 */

import type { FontRef } from '@libretune/gauge-core';

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="insp-field" title={hint}>
      <span className="insp-label">{label}</span>
      {children}
    </label>
  );
}

export function TextField({
  label,
  value,
  placeholder,
  hint,
  onChange,
}: {
  label: string;
  value: string | null | undefined;
  placeholder?: string;
  hint?: string;
  onChange: (value: string | undefined) => void;
}) {
  return (
    <Field label={label} hint={hint}>
      <input
        className="insp-input"
        type="text"
        value={value ?? ''}
        placeholder={placeholder ?? 'inherit'}
        onChange={(e) => onChange(e.target.value.trim() === '' ? undefined : e.target.value)}
      />
    </Field>
  );
}

export function NumberField({
  label,
  value,
  step = 1,
  min,
  max,
  hint,
  onChange,
}: {
  label: string;
  value: number | null | undefined;
  step?: number;
  min?: number;
  max?: number;
  hint?: string;
  onChange: (value: number | undefined) => void;
}) {
  return (
    <Field label={label} hint={hint}>
      <input
        className="insp-input"
        type="number"
        value={value ?? ''}
        step={step}
        min={min}
        max={max}
        placeholder="inherit"
        onChange={(e) => {
          const raw = e.target.value;
          if (raw.trim() === '') return onChange(undefined);
          const n = Number(raw);
          onChange(Number.isFinite(n) ? n : undefined);
        }}
      />
    </Field>
  );
}

export function SelectField<T extends string>({
  label,
  value,
  options,
  hint,
  onChange,
}: {
  label: string;
  value: T | null | undefined;
  options: ReadonlyArray<readonly [T, string]>;
  hint?: string;
  onChange: (value: T | undefined) => void;
}) {
  return (
    <Field label={label} hint={hint}>
      <select
        className="insp-input"
        value={value ?? ''}
        onChange={(e) => onChange(e.target.value === '' ? undefined : (e.target.value as T))}
      >
        <option value="">inherit</option>
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </Field>
  );
}

export function ToggleField({
  label,
  value,
  hint,
  onChange,
}: {
  label: string;
  value: boolean | null | undefined;
  hint?: string;
  onChange: (value: boolean | undefined) => void;
}) {
  return (
    <label className="insp-toggle" title={hint}>
      <input
        type="checkbox"
        checked={value ?? false}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span>{label}</span>
      {value === undefined && <em className="insp-inherit">inherit</em>}
    </label>
  );
}

/**
 * CSS colour with a swatch picker and a hex text input. Values are the
 * format's CSS strings; a colour with alpha uses `#rrggbbaa`. Clearing the
 * text inherits the family default.
 */
export function ColorField({
  label,
  value,
  hint,
  onChange,
}: {
  label: string;
  value: string | null | undefined;
  hint?: string;
  onChange: (value: string | undefined) => void;
}) {
  const valid = typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value) ? value : '#14181f';
  return (
    <Field label={label} hint={hint}>
      <div className="insp-color">
        <input
          type="color"
          value={valid}
          onChange={(e) => onChange(e.target.value)}
          aria-label={`${label} colour`}
        />
        <input
          className="insp-input"
          type="text"
          value={value ?? ''}
          placeholder="inherit"
          onChange={(e) => onChange(e.target.value.trim() === '' ? undefined : e.target.value.trim())}
        />
      </div>
    </Field>
  );
}

/** Font family + weight + italic + tracking, writing a partial FontRef. */
export function FontField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: FontRef | null | undefined;
  onChange: (patch: FontRef) => void;
}) {
  const font = value ?? {};
  return (
    <div className="insp-font">
      <div className="insp-font-heading">{label}</div>
      <div className="insp-row">
        <Field label="Family">
          <input
            className="insp-input"
            type="text"
            list="insp-font-families"
            value={font.family ?? ''}
            placeholder="inherit"
            onChange={(e) =>
              onChange({ ...font, family: e.target.value.trim() === '' ? null : e.target.value })
            }
          />
        </Field>
        <Field label="Weight">
          <select
            className="insp-input"
            value={font.weight ?? ''}
            onChange={(e) =>
              onChange({ ...font, weight: e.target.value === '' ? null : Number(e.target.value) })
            }
          >
            <option value="">inherit</option>
            {[300, 400, 500, 600, 700, 800].map((w) => (
              <option key={w} value={w}>
                {w}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <div className="insp-row">
        <ToggleField
          label="Italic"
          value={font.italic}
          onChange={(v) => onChange({ ...font, italic: v ?? null })}
        />
        <NumberField
          label="Tracking"
          value={font.tracking}
          step={0.01}
          onChange={(v) => onChange({ ...font, tracking: v ?? null })}
        />
      </div>
    </div>
  );
}

export function Section({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="insp-section">
      <h5>{title}</h5>
      {children}
    </div>
  );
}
