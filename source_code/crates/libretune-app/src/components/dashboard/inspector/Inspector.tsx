/**
 * Gauge inspector â€” the tabbed editor for one gauge definition.
 *
 * Data / Look / Motion / Layout. Edits the **gauge file** (shared by every
 * dashboard that references it); the Layout tab edits the selected
 * placement's normalized rectangle.
 *
 * Every field can be cleared back to "inherit", which writes `undefined`
 * so the key disappears from the file and the cascade fills it from the
 * family defaults â€” that distinction is the whole point of the partial
 * token model.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BUILTIN_RENDERERS,
  FEEL_PRESETS,
  PAINTER_API_REFERENCE,
  RENDERER_API_VERSION,
  resolveGauge,
  simulateMotion,
  validatePainterSource,
  type GaugeFile,
  type GaugeInstance,
  type MotionSpec,
  type StyleTokens,
} from '@libretune/gauge-core';
import {
  ColorField,
  FontField,
  NumberField,
  Section,
  SelectField,
  TextField,
  ToggleField,
} from './fields';
import {
  AssetsSection,
  BlinkSection,
  IndicatorSection,
  LampSection,
  isLampGauge,
} from './LampSections';

type Tab = 'data' | 'look' | 'motion' | 'code' | 'layout';

interface InspectorProps {
  gauge: GaugeFile;
  onChange: (next: GaugeFile) => void;
  /** Placement being edited (Layout tab). */
  instance?: GaugeInstance | null;
  onInstanceChange?: (next: GaugeInstance) => void;
  /** Hide the Layout tab when editing unplaced gauges (Studio). */
  showLayout?: boolean;
  /**
   * `gauge` edits the shared gauge file (Data/Look/Motion/Layout);
   * `override` edits a placement's style/motion overrides (Look/Motion).
   */
  mode?: 'gauge' | 'override';
}

type SectionKey = keyof StyleTokens;

/** Immutably patch one style section (palette, needle, â€¦). */
function patchStyle(g: GaugeFile, section: SectionKey, patch: Record<string, unknown>): GaugeFile {
  const style = (g.style ?? {}) as Record<string, Record<string, unknown> | undefined>;
  return {
    ...g,
    style: { ...style, [section]: { ...(style[section] ?? {}), ...patch } } as StyleTokens,
  };
}

/** Patch the top-level motion spec. */
function patchMotion(g: GaugeFile, patch: Record<string, unknown>): GaugeFile {
  return { ...g, motion: { ...(g.motion ?? {}), ...patch } as MotionSpec };
}

const ELEMENT_SLOTS = ['needle', 'value', 'bar', 'zone'] as const;
type ElementSlot = (typeof ELEMENT_SLOTS)[number];

/** Patch one per-element motion override. */
function patchElement(g: GaugeFile, slot: ElementSlot, patch: Record<string, unknown>): GaugeFile {
  const motion = (g.motion ?? {}) as MotionSpec;
  const elements = (motion.elements ?? {}) as Record<string, MotionSpec | undefined>;
  return {
    ...g,
    motion: {
      ...motion,
      elements: { ...elements, [slot]: { ...(elements[slot] ?? {}), ...patch } },
    },
  };
}

/** Clear one per-element override entirely. */
function resetElement(g: GaugeFile, slot: ElementSlot): GaugeFile {
  const motion = (g.motion ?? {}) as MotionSpec;
  const elements = { ...((motion.elements ?? {}) as Record<string, MotionSpec | undefined>) };
  delete elements[slot];
  return { ...g, motion: { ...motion, elements: elements as MotionSpec['elements'] } };
}

const PALETTE_FIELDS: ReadonlyArray<[string, string, string]> = [
  ['face', 'Face', 'Gauge background'],
  ['face_accent', 'Face accent', 'Gradient / inset highlight'],
  ['needle', 'Needle', 'Needle, bar fill, primary line'],
  ['hub', 'Hub', 'Needle centre cap'],
  ['trim', 'Trim', 'Tick marks and structural lines'],
  ['label', 'Label', 'Titles and tick labels'],
  ['value', 'Value', 'Live value text'],
  ['warn', 'Warning', 'Warning zone / state'],
  ['crit', 'Critical', 'Critical zone / state'],
  ['plate', 'Plate', 'Readout plate backdrop'],
  ['glow', 'Glow', 'Needle tip / live dot'],
];

export default function Inspector({
  gauge,
  onChange,
  instance = null,
  onInstanceChange,
  showLayout = true,
  mode = 'gauge',
}: InspectorProps) {
  const [tab, setTab] = useState<Tab>('data');
  const data = gauge.data;

  const tabs: Tab[] =
    mode === 'override'
      ? ['look', 'motion']
      : (['data', 'look', 'motion', 'code', ...(showLayout ? (['layout'] as const) : [])] as Tab[]);
  const activeTab: Tab = tabs.includes(tab) ? tab : tabs[0];

  const setData = (patch: Record<string, unknown>) =>
    onChange({ ...gauge, data: { ...data, ...patch } as GaugeFile['data'] });
  const setStyle = (section: SectionKey, patch: Record<string, unknown>) =>
    onChange(patchStyle(gauge, section, patch));

  return (
    <div className="inspector">
      <div className="inspector-tabs">
        {tabs.map((t) => (
          <button
            key={t}
            type="button"
            className={activeTab === t ? 'inspector-tab active' : 'inspector-tab'}
            onClick={() => setTab(t)}
          >
            {t === 'data' ? 'Data' : t === 'look' ? 'Look' : t === 'motion' ? 'Motion' : t === 'code' ? 'Code' : 'Layout'}
          </button>
        ))}
      </div>

      <div className="inspector-body">
        {activeTab === 'data' && (
          <>
            <Section title="Identity">
              <TextField
                label="Name"
                value={gauge.name}
                onChange={(v) => onChange({ ...gauge, name: v ?? 'Gauge' })}
              />
              <SelectField
                label="Renderer"
                value={gauge.renderer.id as (typeof BUILTIN_RENDERERS)[number]}
                options={BUILTIN_RENDERERS.map((id) => [id, id] as const)}
                onChange={(v) => onChange({ ...gauge, renderer: { ...gauge.renderer, id: v ?? gauge.renderer.id } })}
              />
            </Section>

            <Section title="Binding">
              <TextField label="Channel" value={data.channel} onChange={(v) => setData({ channel: v ?? '' })} />
              <TextField label="Units" value={data.units ?? null} onChange={(v) => setData({ units: v ?? null })} />
              <NumberField
                label="Digits"
                value={data.digits}
                step={1}
                min={0}
                max={6}
                onChange={(v) => setData({ digits: v ?? 0 })}
              />
              <ToggleField
                label="Peak hold"
                hint="Draw a marker at the highest value seen"
                value={data.peak_hold ?? undefined}
                onChange={(v) => setData({ peak_hold: v ?? null })}
              />
              <TextField
                label="Enabled condition"
                hint="INI boolean expression; gauge hidden when false"
                placeholder="e.g. hasLambdaSensor"
                value={data.enabled_condition ?? null}
                onChange={(v) => setData({ enabled_condition: v ?? null })}
              />
            </Section>

            <Section title="Range">
              <div className="insp-row">
                <NumberField label="Min" value={data.range.min} onChange={(v) => setData({ range: { ...data.range, min: v ?? 0 } })} />
                <NumberField label="Max" value={data.range.max} onChange={(v) => setData({ range: { ...data.range, max: v ?? 100 } })} />
              </div>
            </Section>

            <Section title="Thresholds">
              <div className="insp-row">
                <NumberField label="Low warn" value={data.low_warn ?? null} onChange={(v) => setData({ low_warn: v ?? null })} />
                <NumberField label="Low crit" value={data.low_crit ?? null} onChange={(v) => setData({ low_crit: v ?? null })} />
              </div>
              <div className="insp-row">
                <NumberField label="High warn" value={data.warn ?? null} onChange={(v) => setData({ warn: v ?? null })} />
                <NumberField label="High crit" value={data.crit ?? null} onChange={(v) => setData({ crit: v ?? null })} />
              </div>
            </Section>

            {isLampGauge(gauge) && <IndicatorSection gauge={gauge} onChange={onChange} />}
          </>
        )}

        {activeTab === 'look' && (
          <>
            <Section title="Palette">
              <div className="insp-grid-2">
                {PALETTE_FIELDS.map(([key, label, hint]) => (
                  <ColorField
                    key={key}
                    label={label}
                    hint={hint}
                    value={(gauge.style?.palette as Record<string, string | undefined> | undefined)?.[key] ?? null}
                    onChange={(v) => setStyle('palette', { [key]: v ?? null })}
                  />
                ))}
              </div>
            </Section>

            <Section title="Face">
              <SelectField
                label="Material"
                value={gauge.style?.face?.material ?? undefined}
                options={[
                  ['flat', 'Flat'],
                  ['gradient', 'Gradient'],
                  ['brushed', 'Brushed'],
                  ['carbon', 'Carbon'],
                  ['matte', 'Matte'],
                  ['image', 'Image asset'],
                ]}
                onChange={(v) => setStyle('face', { material: v ?? null })}
              />
              <div className="insp-row">
                <NumberField label="Radius" value={gauge.style?.face?.radius ?? null} step={0.01} onChange={(v) => setStyle('face', { radius: v ?? null })} />
                <NumberField label="Inset" value={gauge.style?.face?.inset ?? null} step={0.01} onChange={(v) => setStyle('face', { inset: v ?? null })} />
              </div>
            </Section>

            <Section title="Bezel">
              <SelectField
                label="Style"
                value={gauge.style?.bezel?.style ?? undefined}
                options={[
                  ['flat', 'Flat'],
                  ['metallic', 'Metallic'],
                  ['double', 'Double'],
                  ['none', 'None'],
                ]}
                onChange={(v) => setStyle('bezel', { style: v ?? null })}
              />
              <div className="insp-row">
                <NumberField label="Width" value={gauge.style?.bezel?.width ?? null} step={0.01} onChange={(v) => setStyle('bezel', { width: v ?? null })} />
                <ToggleField label="Highlight" value={gauge.style?.bezel?.highlight ?? undefined} onChange={(v) => setStyle('bezel', { highlight: v ?? null })} />
              </div>
            </Section>

            <Section title="Ticks">
              <div className="insp-row">
                <NumberField label="Major" value={gauge.style?.ticks?.major ?? null} step={1} onChange={(v) => setStyle('ticks', { major: v ?? null })} />
                <NumberField label="Minor / major" value={gauge.style?.ticks?.minor_per_major ?? null} step={1} onChange={(v) => setStyle('ticks', { minor_per_major: v ?? null })} />
              </div>
              <div className="insp-row">
                <NumberField label="Length" value={gauge.style?.ticks?.length ?? null} step={0.01} onChange={(v) => setStyle('ticks', { length: v ?? null })} />
                <NumberField label="Width" value={gauge.style?.ticks?.width ?? null} step={0.01} onChange={(v) => setStyle('ticks', { width: v ?? null })} />
              </div>
              <div className="insp-row">
                <SelectField
                  label="Placement"
                  value={gauge.style?.ticks?.placement ?? undefined}
                  options={[
                    ['inside', 'Inside'],
                    ['outside', 'Outside'],
                  ]}
                  onChange={(v) => setStyle('ticks', { placement: v ?? null })}
                />
                <ToggleField label="Skip when small" value={gauge.style?.ticks?.skip_small ?? undefined} onChange={(v) => setStyle('ticks', { skip_small: v ?? null })} />
              </div>
              <div className="insp-row">
                <NumberField label="Label size" value={gauge.style?.labels?.size ?? null} step={0.01} onChange={(v) => setStyle('labels', { size: v ?? null })} />
                <NumberField label="Label rotation" value={gauge.style?.labels?.rotation ?? null} step={1} onChange={(v) => setStyle('labels', { rotation: v ?? null })} />
              </div>
              <FontField
                label="Tick label font"
                value={gauge.style?.labels?.font}
                onChange={(font) => setStyle('labels', { font })}
              />
            </Section>

            <Section title="Needle">
              <SelectField
                label="Shape"
                value={gauge.style?.needle?.shape ?? undefined}
                options={[
                  ['blade', 'Blade'],
                  ['tapered', 'Tapered'],
                  ['sword', 'Sword'],
                  ['dot', 'Dot'],
                  ['image', 'Image asset'],
                ]}
                onChange={(v) => setStyle('needle', { shape: v ?? null })}
              />
              <div className="insp-row">
                <NumberField label="Length" value={gauge.style?.needle?.length ?? null} step={0.01} onChange={(v) => setStyle('needle', { length: v ?? null })} />
                <NumberField label="Width" value={gauge.style?.needle?.width ?? null} step={0.005} onChange={(v) => setStyle('needle', { width: v ?? null })} />
              </div>
              <div className="insp-row">
                <NumberField label="Taper" value={gauge.style?.needle?.taper ?? null} step={0.05} onChange={(v) => setStyle('needle', { taper: v ?? null })} />
                <NumberField label="Hub radius" value={gauge.style?.needle?.hub_radius ?? null} step={0.01} onChange={(v) => setStyle('needle', { hub_radius: v ?? null })} />
              </div>
              <div className="insp-row">
                <NumberField label="Glow" value={gauge.style?.needle?.glow ?? null} step={0.05} onChange={(v) => setStyle('needle', { glow: v ?? null })} />
                <ToggleField label="Shadow" value={gauge.style?.needle?.shadow ?? undefined} onChange={(v) => setStyle('needle', { shadow: v ?? null })} />
              </div>
            </Section>

            <Section title="Readout">
              <div className="insp-row">
                <NumberField label="Size" value={gauge.style?.readout?.size ?? null} step={0.01} onChange={(v) => setStyle('readout', { size: v ?? null })} />
                <NumberField label="Plate radius" value={gauge.style?.readout?.plate_radius ?? null} step={0.01} onChange={(v) => setStyle('readout', { plate_radius: v ?? null })} />
              </div>
              <div className="insp-row">
                <ToggleField label="Tabular" value={gauge.style?.readout?.tabular ?? undefined} onChange={(v) => setStyle('readout', { tabular: v ?? null })} />
                <ToggleField label="Plate" value={gauge.style?.readout?.plate ?? undefined} onChange={(v) => setStyle('readout', { plate: v ?? null })} />
              </div>
              <div className="insp-row">
                <ToggleField label="Unit inline" value={gauge.style?.readout?.unit_inline ?? undefined} onChange={(v) => setStyle('readout', { unit_inline: v ?? null })} />
                <SelectField
                  label="Align"
                  value={gauge.style?.readout?.align ?? undefined}
                  options={[
                    ['left', 'Left'],
                    ['center', 'Center'],
                    ['right', 'Right'],
                  ]}
                  onChange={(v) => setStyle('readout', { align: v ?? null })}
                />
              </div>
              <FontField
                label="Value font"
                value={gauge.style?.readout?.font}
                onChange={(font) => setStyle('readout', { font })}
              />
            </Section>

            <Section title="Title">
              <div className="insp-row">
                <NumberField label="Size" value={gauge.style?.title?.size ?? null} step={0.01} onChange={(v) => setStyle('title', { size: v ?? null })} />
                <SelectField
                  label="Transform"
                  value={gauge.style?.title?.transform ?? undefined}
                  options={[
                    ['upper', 'UPPER'],
                    ['as_is', 'As is'],
                  ]}
                  onChange={(v) => setStyle('title', { transform: v ?? null })}
                />
              </div>
              <SelectField
                label="Position"
                value={gauge.style?.title?.position ?? undefined}
                options={[
                  ['auto', 'Auto'],
                  ['top', 'Top'],
                  ['bottom', 'Bottom'],
                ]}
                onChange={(v) => setStyle('title', { position: v ?? null })}
              />
              <FontField
                label="Title font"
                value={gauge.style?.title?.font}
                onChange={(font) => setStyle('title', { font })}
              />
            </Section>

            <Section title="Zones & effects">
              <div className="insp-row">
                <NumberField label="Zone width" value={gauge.style?.zones?.width ?? null} step={0.01} onChange={(v) => setStyle('zones', { width: v ?? null })} />
                <NumberField label="Zone inset" value={gauge.style?.zones?.inset ?? null} step={0.01} onChange={(v) => setStyle('zones', { inset: v ?? null })} />
              </div>
              <div className="insp-row">
                <NumberField label="Opacity" value={gauge.style?.zones?.opacity ?? null} step={0.05} onChange={(v) => setStyle('zones', { opacity: v ?? null })} />
                <ToggleField label="Rounded caps" value={gauge.style?.zones?.rounded_caps ?? undefined} onChange={(v) => setStyle('zones', { rounded_caps: v ?? null })} />
              </div>
              <div className="insp-row">
                <NumberField label="Outer shadow" value={gauge.style?.effects?.outer_shadow ?? null} step={0.05} onChange={(v) => setStyle('effects', { outer_shadow: v ?? null })} />
                <ToggleField label="Reflection" value={gauge.style?.effects?.reflection ?? undefined} onChange={(v) => setStyle('effects', { reflection: v ?? null })} />
              </div>
              <div className="insp-row">
                <ToggleField label="Vignette" value={gauge.style?.effects?.vignette ?? undefined} onChange={(v) => setStyle('effects', { vignette: v ?? null })} />
                <ToggleField label="Text shadow" value={gauge.style?.effects?.text_shadow ?? undefined} onChange={(v) => setStyle('effects', { text_shadow: v ?? null })} />
              </div>
            </Section>

            {isLampGauge(gauge) && <LampSection gauge={gauge} onChange={onChange} />}
            <AssetsSection gauge={gauge} onChange={onChange} />
          </>
        )}

        {activeTab === 'motion' && (
          <MotionTab gauge={gauge} onChange={onChange} />
        )}

        {activeTab === 'code' && <CodeTab gauge={gauge} onChange={onChange} />}

        {activeTab === 'layout' && instance && onInstanceChange && (
          <>
            <Section title="Placement">
              <div className="insp-row">
                <NumberField label="X" value={instance.layout.x} step={0.01} min={0} max={1} onChange={(v) => onInstanceChange({ ...instance, layout: { ...instance.layout, x: v ?? 0 } })} />
                <NumberField label="Y" value={instance.layout.y} step={0.01} min={0} max={1} onChange={(v) => onInstanceChange({ ...instance, layout: { ...instance.layout, y: v ?? 0 } })} />
              </div>
              <div className="insp-row">
                <NumberField label="Width" value={instance.layout.w} step={0.01} min={0.01} max={1} onChange={(v) => onInstanceChange({ ...instance, layout: { ...instance.layout, w: v ?? 0.25 } })} />
                <NumberField label="Height" value={instance.layout.h} step={0.01} min={0.01} max={1} onChange={(v) => onInstanceChange({ ...instance, layout: { ...instance.layout, h: v ?? 0.25 } })} />
              </div>
              <SelectField
                label="Anchor"
                value={instance.anchor ?? undefined}
                options={[
                  ['top_left', 'Top left'],
                  ['top', 'Top'],
                  ['top_right', 'Top right'],
                  ['left', 'Left'],
                  ['center', 'Center'],
                  ['right', 'Right'],
                  ['bottom_left', 'Bottom left'],
                  ['bottom', 'Bottom'],
                  ['bottom_right', 'Bottom right'],
                  ['fill', 'Fill'],
                ]}
                onChange={(v) => onInstanceChange({ ...instance, anchor: v ?? null })}
              />
            </Section>
            <Section title="Overrides">
              <TextField
                label="Channel override"
                value={instance.channel_override ?? null}
                onChange={(v) => onInstanceChange({ ...instance, channel_override: v ?? null })}
              />
              <TextField
                label="Enabled condition"
                value={instance.enabled_condition ?? null}
                onChange={(v) => onInstanceChange({ ...instance, enabled_condition: v ?? null })}
              />
            </Section>
          </>
        )}
      </div>
    </div>
  );
}

/** Motion tab: presets, model parameters, per-element overrides, bench. */
function MotionTab({ gauge, onChange }: { gauge: GaugeFile; onChange: (next: GaugeFile) => void }) {
  const motion = (gauge.motion ?? {}) as MotionSpec;
  const resolved = useMemo(() => resolveGauge({ gauge }), [gauge]);
  const span = gauge.data.range.max - gauge.data.range.min;

  const setMotion = (patch: Record<string, unknown>) => onChange(patchMotion(gauge, patch));

  return (
    <>
      <Section title="Feel preset">
        <div className="insp-presets">
          <button
            type="button"
            className={!motion.preset ? 'insp-preset active' : 'insp-preset'}
            onClick={() => setMotion({ preset: null })}
          >
            Custom
          </button>
          {FEEL_PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              title={p.description}
              className={motion.preset === p.id ? 'insp-preset active' : 'insp-preset'}
              onClick={() => setMotion({ preset: p.id })}
            >
              {p.label}
            </button>
          ))}
        </div>
        <p className="insp-hint">
          A preset fills every motion field the gauge doesn't set itself. Pick
          Custom and set fields below for a one-off feel.
        </p>
      </Section>

      <Section title="Response">
        <SelectField
          label="Model"
          value={motion.model ?? undefined}
          options={[
            ['instant', 'Instant'],
            ['ema', 'Smoothing (EMA)'],
            ['spring', 'Spring'],
          ]}
          onChange={(v) => setMotion({ model: v ?? null })}
        />
        {motion.model === 'spring' && (
          <div className="insp-row">
            <NumberField label="Stiffness (Ï‰nÂ²)" value={motion.stiffness ?? null} step={1} onChange={(v) => setMotion({ stiffness: v ?? null })} />
            <NumberField label="Damping ratio" value={motion.damping_ratio ?? null} step={0.05} onChange={(v) => setMotion({ damping_ratio: v ?? null })} />
          </div>
        )}
        {(motion.model === 'ema' || motion.model == null) && (
          <NumberField label="Time constant (ms)" value={motion.tau_ms ?? null} step={5} onChange={(v) => setMotion({ tau_ms: v ?? null })} />
        )}
        <div className="insp-row">
          <NumberField label="Rise scale" value={motion.rise_scale ?? null} step={0.05} onChange={(v) => setMotion({ rise_scale: v ?? null })} />
          <NumberField label="Fall scale" value={motion.fall_scale ?? null} step={0.05} onChange={(v) => setMotion({ fall_scale: v ?? null })} />
        </div>
        <div className="insp-row">
          <NumberField label="Max slew (ranges/s)" value={motion.max_slew ?? null} step={0.5} onChange={(v) => setMotion({ max_slew: v ?? null })} />
          <NumberField label="Deadband (fraction)" value={motion.deadband ?? null} step={0.005} onChange={(v) => setMotion({ deadband: v ?? null })} />
        </div>
        <div className="insp-row">
          <NumberField label="Jitter (units)" value={motion.jitter ?? null} step={1} onChange={(v) => setMotion({ jitter: v ?? null })} />
          <NumberField label="Refresh (Hz)" value={motion.refresh_hz ?? null} step={5} onChange={(v) => setMotion({ refresh_hz: v ?? null })} />
        </div>
      </Section>

      <Section title="Spike flash">
        <ToggleField
          label="Enabled"
          value={motion.spike?.enabled ?? undefined}
          onChange={(v) => setMotion({ spike: { ...(motion.spike ?? {}), enabled: v ?? null } })}
        />
        <div className="insp-row">
          <NumberField label="Threshold (fraction)" value={motion.spike?.fraction ?? null} step={0.01} onChange={(v) => setMotion({ spike: { ...(motion.spike ?? {}), fraction: v ?? null } })} />
          <NumberField label="Hold (ms)" value={motion.spike?.hold_ms ?? null} step={50} onChange={(v) => setMotion({ spike: { ...(motion.spike ?? {}), hold_ms: v ?? null } })} />
        </div>
      </Section>

      {isLampGauge(gauge) && <BlinkSection gauge={gauge} onChange={onChange} />}

      <MotionBench gauge={gauge} motion={resolved.motion} span={span} />

      <Section title="Per-element timing">
        <p className="insp-hint">
          Override the gauge-wide feel for one element â€” e.g. a springing
          needle with instant digits.
        </p>
        {ELEMENT_SLOTS.map((slot) => {
          const spec = (motion.elements as Record<string, MotionSpec | undefined> | undefined)?.[slot];
          return (
            <div key={slot} className="insp-element-row">
              <div className="insp-element-head">
                <strong>{slot === 'value' ? 'Value text' : slot === 'bar' ? 'Bar fill' : slot === 'zone' ? 'Zone' : 'Needle'}</strong>
                {spec && (
                  <button type="button" className="insp-link" onClick={() => onChange(resetElement(gauge, slot))}>
                    reset
                  </button>
                )}
              </div>
              <SelectField
                label="Model"
                value={spec?.model ?? undefined}
                options={[
                  ['instant', 'Instant'],
                  ['ema', 'EMA'],
                  ['spring', 'Spring'],
                ]}
                onChange={(v) => onChange(patchElement(gauge, slot, { model: v ?? null }))}
              />
              {spec?.model === 'spring' ? (
                <div className="insp-row">
                  <NumberField
                    label="Stiffness"
                    value={spec?.stiffness ?? null}
                    step={1}
                    onChange={(v) => onChange(patchElement(gauge, slot, { stiffness: v ?? null }))}
                  />
                  <NumberField
                    label="Damping"
                    value={spec?.damping_ratio ?? null}
                    step={0.05}
                    onChange={(v) => onChange(patchElement(gauge, slot, { damping_ratio: v ?? null }))}
                  />
                </div>
              ) : (
                <NumberField
                  label="Time constant (ms)"
                  value={spec?.tau_ms ?? null}
                  step={5}
                  onChange={(v) => onChange(patchElement(gauge, slot, { tau_ms: v ?? null }))}
                />
              )}
            </div>
          );
        })}
      </Section>
    </>
  );
}

/** Step-response graph drawn from the engine's own simulator. */
function MotionBench({
  gauge,
  motion,
  span,
}: {
  gauge: GaugeFile;
  motion: ReturnType<typeof resolveGauge>['motion'];
  span: number;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const w = Math.max(1, Math.round(rect.width));
    const h = Math.max(1, Math.round(rect.height));
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    const from = gauge.data.range.min;
    const to = from + span * 0.62;
    const sim = simulateMotion(motion, span, from, to, { durationMs: 1400, dtMs: 8 });
    const lo = Math.min(from, ...sim.samples);
    const hi = Math.max(to, ...sim.samples);
    const yOf = (v: number) => h - 14 - ((v - lo) / (hi - lo || 1)) * (h - 24);

    // Baseline + target.
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.25)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, yOf(from));
    ctx.lineTo(w, yOf(from));
    ctx.stroke();
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.5)';
    ctx.beginPath();
    ctx.moveTo(0, yOf(to));
    ctx.lineTo(w, yOf(to));
    ctx.stroke();
    ctx.setLineDash([]);

    // Trace.
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    sim.samples.forEach((v, i) => {
      const x = (i / Math.max(1, sim.samples.length - 1)) * w;
      if (i === 0) ctx.moveTo(x, yOf(v));
      else ctx.lineTo(x, yOf(v));
    });
    ctx.stroke();

    // Annotation.
    ctx.fillStyle = 'rgba(203, 213, 225, 0.9)';
    ctx.font = '10px "IBM Plex Mono", monospace';
    const settle = sim.settleMs == null ? 'not settled' : `${Math.round(sim.settleMs)} ms`;
    ctx.fillText(`${settle}  Â·  ${(sim.overshoot * 100).toFixed(1)} % overshoot`, 6, 12);
  }, [motion, gauge.data.range.min, span]);

  return <canvas ref={canvasRef} className="insp-bench" />;
}

/** Starter renderer for "Add custom code" — valid, readable, and small. */
const CUSTOM_TEMPLATE = `function drawStatic(ctx) {
  const s = ctx.sink;
  s.setFillStyle(ctx.style.palette.face);
  s.roundRect(0, 0, ctx.width, ctx.height, 10);
  s.fill();
}

function drawDynamic(ctx) {
  const s = ctx.sink;
  const { min, max } = ctx.data.range;
  const span = max - min || 1;
  const pct = Math.max(0, Math.min(1, (ctx.values.bar - min) / span));
  const pad = 12;
  const w = ctx.width - pad * 2;
  const h = ctx.height * 0.32;
  const y = ctx.height / 2 - h / 2;
  s.setFillStyle('rgba(148, 163, 184, 0.22)');
  s.roundRect(pad, y, w, h, h / 2);
  s.fill();
  s.setFillStyle(ctx.style.palette.needle);
  s.roundRect(pad, y, Math.max(h, w * pct), h, h / 2);
  s.fill();
  s.fillText({
    text: String(Math.round(ctx.values.value)),
    x: ctx.width / 2,
    y: y - 8,
    font: '13px sans-serif',
    color: ctx.style.palette.value,
    align: 'center',
    baseline: 'bottom',
  });
}
`;

/**
 * Code tab — author a custom renderer in `ltgauge-draw/1`.
 *
 * The source is validated statically here; execution happens in the
 * sandbox worker (see the engine's `SandboxedRenderer`). Saving writes
 * `renderer.source` + `renderer.api`; clearing them returns the gauge to
 * its built-in renderer id.
 */
function CodeTab({ gauge, onChange }: { gauge: GaugeFile; onChange: (next: GaugeFile) => void }) {
  const savedSource = gauge.renderer.source ?? null;
  const [draft, setDraft] = useState<string>(savedSource ?? '');

  // Reset the editor when a different gauge becomes selected.
  useEffect(() => {
    setDraft(gauge.renderer.source ?? '');
  }, [gauge.id, gauge.renderer.source]);

  const validation = useMemo(
    () => (draft.trim() ? validatePainterSource(draft) : { ok: false, diagnostics: [] }),
    [draft],
  );
  const dirty = draft !== (savedSource ?? '');

  return (
    <>
      <Section title="Custom renderer">
        {!savedSource && !draft.trim() && (
          <>
            <p className="insp-hint">
              This gauge uses the built-in <code>{gauge.renderer.id}</code> renderer.
              Custom code replaces it with a script that draws through the same
              drawing API, sandboxed in a worker.
            </p>
            <button
              type="button"
              className="dashboard-btn"
              onClick={() => setDraft(CUSTOM_TEMPLATE)}
            >
              Start from template
            </button>
          </>
        )}

        {(savedSource || draft.trim()) && (
          <>
            <textarea
              className="insp-code"
              spellCheck={false}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              rows={16}
            />
            <div className={validation.ok ? 'insp-code-status ok' : 'insp-code-status bad'}>
              {validation.ok
                ? `Valid · ${draft.length} bytes`
                : validation.diagnostics.length === 0
                  ? 'Empty — nothing to validate'
                  : validation.diagnostics
                      .map(
                        (d) =>
                          `${d.line != null ? `L${d.line}:${d.column ?? 0} ` : ''}${d.message}`,
                      )
                      .join('\n')}
            </div>
            <div className="gauge-list-actions">
              <button
                type="button"
                className="dashboard-btn"
                disabled={!validation.ok || !dirty}
                onClick={() =>
                  onChange({
                    ...gauge,
                    renderer: {
                      ...gauge.renderer,
                      source: draft,
                      api: RENDERER_API_VERSION,
                    },
                  })
                }
              >
                Save code
              </button>
              <button
                type="button"
                className="dashboard-btn"
                disabled={!dirty}
                onClick={() => setDraft(savedSource ?? '')}
              >
                Revert
              </button>
              <button
                type="button"
                className="dashboard-btn danger"
                onClick={() => {
                  setDraft('');
                  onChange({
                    ...gauge,
                    renderer: { ...gauge.renderer, source: null, api: null },
                  });
                }}
              >
                Remove code
              </button>
            </div>
            <p className="insp-hint">
              Custom renderers run in a sandbox worker: forbidden globals are
              rejected at save time, frames are capped and time-limited, and a
              failing renderer falls back to the digital readout.
            </p>
          </>
        )}

        <details className="insp-api-doc">
          <summary>API reference (ltgauge-draw/1)</summary>
          <pre>{PAINTER_API_REFERENCE}</pre>
        </details>
      </Section>
    </>
  );
}
