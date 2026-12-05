/**
 * `GaugeHost` — one gauge instance's rendering lifecycle.
 *
 * Owns:
 *  - the resolved style/motion for one gauge placement (cascade applied),
 *  - the four per-element integrators (needle / value / bar / zone),
 *  - the peak-hold tracker and the transient-spike flash timer,
 *  - a sample ring buffer for time-series renderers,
 *  - the **static layer cache**: `drawStatic` renders once into an
 *    offscreen bitmap keyed by a hash of (size, style, data, name,
 *    renderer); every frame then blits that bitmap and draws only
 *    `drawDynamic` on top. This is what keeps two dozen gauges affordable.
 *
 * Framework-free by design: the app's React component owns the rAF loop
 * and the store subscription; this class owns pixels and motion.
 */

import { CanvasSink } from '../draw/canvas';
import { replayDrawOps, type DrawOp } from '../draw/record';
import { AssetCache } from './assets';
import { SandboxedRenderer, type SandboxRunner } from '../sandbox/executor';
import type { SandboxFrame } from '../sandbox/protocol';
import type { GaugeFile } from '../generated/GaugeFile';
import type { GaugeInstance } from '../generated/GaugeInstance';
import type { DashDefaults } from '../generated/DashDefaults';
import type { OnWhen } from '../generated/OnWhen';
import { isSpike } from '../motion/ema';
import { createMotionState, isSettled, stepMotion } from '../motion/step';
import type { MotionState } from '../motion/types';
import { rangePct, zoneFor } from '../render/paint';
import { FALLBACK_RENDERER, getRenderer } from '../render';
import type { GaugeRenderer, GaugeValues, LampState, RenderFrame } from '../render/types';
import { resolveGauge } from '../style/resolve';
import type { LayerDefaults } from '../style/resolve';
import type { ResolvedMotion } from '../motion/types';
import type { ResolvedStyle } from '../style/types';

/** Minimal 2D canvas surface (HTMLCanvasElement / OffscreenCanvas / test stubs). */
export interface GaugeCanvasLike {
  width: number;
  height: number;
  getContext(contextId: '2d'): CanvasRenderingContext2D | null;
}

/** Live channel values, injected by the host application. */
export interface ChannelSource {
  getValue(channel: string): number | undefined;
}

export interface GaugeHostOptions {
  canvas: GaugeCanvasLike;
  gauge: GaugeFile;
  appDefaults?: LayerDefaults | null;
  dashboardDefaults?: DashDefaults | null;
  instance?: Pick<GaugeInstance, 'style_overrides' | 'motion_overrides' | 'channel_override'> | null;
  channelSource?: ChannelSource | null;
  /** Overrides the channel value (designer preview / gauge demo). */
  valueProvider?: (() => number | undefined) | null;
  /** Static-layer canvas factory; defaults to OffscreenCanvas. */
  createStaticCanvas?: (w: number, h: number) => GaugeCanvasLike;
  /** Custom-renderer runner factory (tests inject a stub; default spawns a worker). */
  createSandboxRunner?: (source: string, api: string) => SandboxRunner;
  /** Sample interval for the time-series history buffer. */
  sampleIntervalMs?: number;
  /** History buffer capacity (samples). */
  historyLimit?: number;
}

const DEFAULT_SAMPLE_MS = 100;
const DEFAULT_HISTORY_LIMIT = 240;

/** Failed sandbox starts are retried this many times before latching. */
const MAX_SANDBOX_RESTARTS = 3;
const SLOTS = ['needle', 'value', 'bar', 'zone'] as const;
type Slot = (typeof SLOTS)[number];

export class GaugeHost {
  private readonly canvas: GaugeCanvasLike;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly createStaticCanvas?: (w: number, h: number) => GaugeCanvasLike;
  private readonly createSandboxRunner?: (source: string, api: string) => SandboxRunner;
  private readonly sampleIntervalMs: number;
  private readonly historyLimit: number;

  private gauge: GaugeFile;
  private style!: ResolvedStyle;
  private motion!: ResolvedMotion;
  private renderer: GaugeRenderer = FALLBACK_RENDERER;
  private diagnostics: string[] = [];

  private appDefaults: LayerDefaults | null;
  private dashboardDefaults: DashDefaults | null;
  private instance: GaugeHostOptions['instance'];
  private channelSource: ChannelSource | null;
  private valueProvider: (() => number | undefined) | null;

  private states: Record<Slot, MotionState>;
  private values: GaugeValues;
  private peak: number | null = null;
  private history: number[] = [];
  private lastSampleAt = 0;
  private lastNow = 0;
  private spikeUntil = 0;

  private staticCanvas: GaugeCanvasLike | null = null;
  private staticKey = '';
  private cssW = 0;
  private cssH = 0;
  private dpr = 1;

  // Custom-renderer sandbox state.
  private sandboxRunner: SandboxRunner | null = null;
  private sandboxFailed = false;
  private sandboxErrorMessage: string | null = null;
  /** Consecutive failed starts; a transient one is retried, a broken
   * painter (or a renderer that keeps overrunning) is left on the built-in
   * fallback until the gauge changes. */
  private sandboxAttempts = 0;
  private sandboxRetryAt = 0;

  // Embedded artwork (`assets.images`): decoded once per gauge and handed to
  // renderers through the frame, and to painters through the sink's asset ops.
  private assets!: AssetCache;
  /** Lamp state carried across frames so `jitter` can act as hysteresis. */
  private lamp: LampState = { on: false, blinking: false, visible: false, phase: 0 };
  private sandboxGeneration = 0;
  private sandboxStaticOps: DrawOp[] | null = null;
  private sandboxStaticOpsKey = '';
  private sandboxStaticBitmapKey = '';
  private sandboxDynamicOps: DrawOp[] = [];
  private sandboxPendingStatic = false;
  private sandboxPendingDynamic = false;

  constructor(opts: GaugeHostOptions) {
    this.canvas = opts.canvas;
    const ctx = opts.canvas.getContext('2d');
    if (!ctx) throw new Error('GaugeHost: canvas has no 2D context');
    this.ctx = ctx;
    this.createStaticCanvas = opts.createStaticCanvas;
    this.createSandboxRunner = opts.createSandboxRunner;
    this.sampleIntervalMs = opts.sampleIntervalMs ?? DEFAULT_SAMPLE_MS;
    this.historyLimit = opts.historyLimit ?? DEFAULT_HISTORY_LIMIT;

    this.gauge = opts.gauge;
    this.appDefaults = opts.appDefaults ?? null;
    this.dashboardDefaults = opts.dashboardDefaults ?? null;
    this.instance = opts.instance ?? null;
    this.channelSource = opts.channelSource ?? null;
    this.valueProvider = opts.valueProvider ?? null;
    this.assets = this.createAssetCache(opts.gauge);

    this.resolveLayers();
    const initial = this.readRaw() ?? this.gauge.data.range.min;
    this.states = {
      needle: createMotionState(initial),
      value: createMotionState(initial),
      bar: createMotionState(initial),
      zone: createMotionState(initial),
    };
    this.values = { needle: initial, value: initial, bar: initial, zone: initial };
  }

  // --- configuration --------------------------------------------------------

  /** Replace the gauge (designer edits) and rebuild the static cache. */
  setGauge(gauge: GaugeFile): void {
    this.gauge = gauge;
    // Rebuild the asset cache only when the artwork itself changed — the ids
    // *and* the encoded bytes, so re-encoding an image under an existing id
    // re-decodes instead of drawing the old bitmap. In-place style edits
    // leave the cache (and its decoded images) alone.
    if (!this.assets.matches(gauge.assets)) {
      this.assets.dispose();
      this.assets = this.createAssetCache(gauge);
    }
    this.resolveLayers();
    this.invalidate();
  }

  /** Replace cascade layers (dashboard defaults / instance overrides). */
  setLayers(layers: {
    appDefaults?: LayerDefaults | null;
    dashboardDefaults?: DashDefaults | null;
    instance?: GaugeHostOptions['instance'];
  }): void {
    if (layers.appDefaults !== undefined) this.appDefaults = layers.appDefaults;
    if (layers.dashboardDefaults !== undefined) this.dashboardDefaults = layers.dashboardDefaults;
    if (layers.instance !== undefined) this.instance = layers.instance;
    this.resolveLayers();
    this.invalidate();
  }

  /** Update the data source (channel lookup / designer preview). */
  setSources(sources: {
    channelSource?: ChannelSource | null;
    valueProvider?: (() => number | undefined) | null;
  }): void {
    if (sources.channelSource !== undefined) this.channelSource = sources.channelSource;
    if (sources.valueProvider !== undefined) this.valueProvider = sources.valueProvider;
  }

  /** Resize the backing store (CSS pixels + device pixel ratio). */
  resize(cssW: number, cssH: number, dpr: number): void {
    if (cssW <= 0 || cssH <= 0) return;
    if (cssW === this.cssW && cssH === this.cssH && dpr === this.dpr) return;
    this.cssW = cssW;
    this.cssH = cssH;
    this.dpr = dpr;
    this.canvas.width = Math.max(1, Math.round(cssW * dpr));
    this.canvas.height = Math.max(1, Math.round(cssH * dpr));
    this.invalidateStatic();
  }

  /** Force the static layer to be re-rendered on the next frame. */
  invalidateStatic(): void {
    this.staticKey = '';
  }

  /** Re-render the static layer and reset motion to the current value. */
  invalidate(): void {
    this.invalidateStatic();
    this.peak = null;
    const raw = this.readRaw();
    if (raw !== undefined) {
      for (const slot of SLOTS) this.states[slot] = createMotionState(raw);
    }
  }

  // --- frame ---------------------------------------------------------------

  /** Advance motion and draw one frame. Returns true while still animating. */
  render(nowMs: number): boolean {
    const dt = this.lastNow === 0 ? 1000 / 60 : Math.min(nowMs - this.lastNow, 100);
    this.lastNow = nowMs;

    // A sandbox failure is usually transient (a static/dynamic frame pair
    // racing on resize). Retry a couple of times with backoff before leaving
    // the gauge on its built-in fallback for good.
    if (
      this.sandboxFailed &&
      this.hasCustomRenderer &&
      this.sandboxAttempts <= MAX_SANDBOX_RESTARTS &&
      nowMs >= this.sandboxRetryAt
    ) {
      this.sandboxFailed = false;
      this.sandboxErrorMessage = null;
      this.resolveLayers();
    }

    const raw = this.readRaw();
    const { min, max } = this.gauge.data.range;
    const span = max - min;

    if (raw !== undefined) {
      for (const slot of SLOTS) {
        this.states[slot] = stepMotion(this.states[slot], raw, dt, this.motion.elements[slot], span);
        this.values[slot] = this.states[slot].value;
      }

      if (this.gauge.data.peak_hold) {
        this.peak = this.peak === null ? raw : Math.max(this.peak, raw);
      }

      if (
        this.motion.spike.enabled &&
        isSpike(raw, this.states.needle.value, min, max, this.motion.spike.fraction)
      ) {
        this.spikeUntil = nowMs + this.motion.spike.holdMs;
      }

      if (nowMs - this.lastSampleAt >= this.sampleIntervalMs) {
        this.lastSampleAt = nowMs;
        this.history.push(raw);
        if (this.history.length > this.historyLimit) this.history.shift();
      }
    }

    this.updateLamp(raw, nowMs);
    this.draw(nowMs);

    // Custom renderers are asynchronous: keep the frame loop alive while a
    // sandboxed frame is in flight so the response gets drawn.
    if (this.sandboxRunner && !this.sandboxFailed) return true;
    // A lamp that is blinking (or an image that is still decoding) must keep
    // the loop alive, or the app's idle re-kick would quantise the blink and
    // artwork would never appear. Only the `led` renderer draws lamp state,
    // though: a healthy custom painter already returned above, and any other
    // built-in ignores `frame.lamp`, so blink there must not pin the loop.
    if (this.lamp.blinking && this.renderer.id === 'led') return true;
    if (this.assets.pending) return true;
    return SLOTS.some((slot) => !isSettled(this.states[slot], span));
  }

  /** Current smoothed display value (needle slot). */
  get displayValue(): number {
    return this.values.needle;
  }

  /** Last sandbox failure message (null while healthy). */
  get sandboxError(): string | null {
    return this.sandboxErrorMessage;
  }

  /** True when this gauge renders through the sandbox. */
  get usesSandbox(): boolean {
    return this.sandboxRunner !== null;
  }

  /** True when the gauge carries its own renderer source. */
  private get hasCustomRenderer(): boolean {
    return Boolean(this.gauge.renderer.source);
  }

  /** Resolver diagnostics (unknown preset/model, etc.). */
  get resolverDiagnostics(): readonly string[] {
    return this.diagnostics;
  }

  /** The renderer currently drawing this gauge. */
  get activeRenderer(): GaugeRenderer {
    return this.renderer;
  }

  /** Per-gauge draw-rate override in Hz (null = follow the app setting). */
  get refreshHz(): number | null {
    return this.motion.refreshHz;
  }

  // --- internals ------------------------------------------------------------

  private resolveLayers(): void {
    const resolved = resolveGauge({
      gauge: this.gauge,
      appDefaults: this.appDefaults,
      dashboardDefaults: this.dashboardDefaults,
      instance: this.instance,
    });
    this.style = resolved.style;
    this.motion = resolved.motion;
    this.diagnostics = resolved.diagnostics.map((d) => d.message);
    this.renderer = getRenderer(this.gauge.renderer.id) ?? FALLBACK_RENDERER;

    // Custom renderers execute in the sandbox; built-ins stay in-process.
    this.teardownSandbox();
    const source = this.gauge.renderer.source ?? null;
    if (source) {
      const api = this.gauge.renderer.api ?? '';
      try {
        this.sandboxRunner = this.createSandboxRunner
          ? this.createSandboxRunner(source, api)
          : new SandboxedRenderer({ source, api });
      } catch (e) {
        this.sandboxFailed = true;
        this.sandboxErrorMessage = e instanceof Error ? e.message : String(e);
      }
    }
  }

  private readRaw(): number | undefined {
    if (this.valueProvider) {
      const v = this.valueProvider();
      if (v !== undefined) return v;
    }
    if (!this.channelSource) return undefined;
    // An explicit per-instance override is authoritative: no fallbacks, so a
    // mis-typed override shows as unbound instead of silently reading another
    // channel.
    const override = this.instance?.channel_override;
    if (override) return this.channelSource.getValue(override);

    const primary = this.gauge.data.channel;
    const value = this.channelSource.getValue(primary);
    if (value !== undefined) return value;
    // `data.fallbacks` — alternate names the same quantity is published under
    // by other ECU definitions (e.g. `clt` vs `coolant`). First hit wins.
    for (const alternate of this.gauge.data.fallbacks ?? []) {
      const fallback = this.channelSource.getValue(alternate);
      if (fallback !== undefined) return fallback;
    }
    return undefined;
  }

  private frame(nowMs: number): RenderFrame {
    return {
      width: this.cssW,
      height: this.cssH,
      style: this.style,
      data: this.gauge.data,
      name: this.gauge.name,
      values: this.values,
      peakValue: this.gauge.data.peak_hold ? this.peak : null,
      history: this.history,
      zone: zoneFor(this.values.needle, this.gauge.data),
      spikeActive: nowMs < this.spikeUntil,
      images: this.assets,
      lamp: this.lamp,
    };
  }

  private draw(nowMs: number): void {
    if (this.cssW <= 0 || this.cssH <= 0) return;
    const ctx = this.ctx;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.scale(this.dpr, this.dpr);
    ctx.clearRect(0, 0, this.cssW, this.cssH);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    this.drawFaceImage();

    const frame = this.frame(nowMs);
    if (this.sandboxRunner && !this.sandboxFailed) {
      this.drawSandboxed(frame);
    } else {
      this.ensureStatic(frame);
      if (this.staticCanvas) {
        ctx.drawImage(
          this.staticCanvas as unknown as CanvasImageSource,
          0,
          0,
          this.cssW,
          this.cssH,
        );
      }
      this.renderer.drawDynamic(frame, new CanvasSink(ctx, this.assets));
    }
  }

  // --- custom renderers -----------------------------------------------------

  private sandboxFrame(frame: RenderFrame): SandboxFrame {
    return {
      width: frame.width,
      height: frame.height,
      style: frame.style,
      data: frame.data,
      name: frame.name,
      values: frame.values,
      peakValue: frame.peakValue,
      history: [...frame.history],
      zone: frame.zone,
      spikeActive: frame.spikeActive,
      lamp: frame.lamp,
      assets: this.assets.ids(),
    };
  }

  private drawSandboxed(frame: RenderFrame): void {
    const runner = this.sandboxRunner;
    if (!runner) return;
    const generation = this.sandboxGeneration;
    const key = staticKeyOf(frame, this.dpr, `sandbox:${this.gauge.renderer.id}`);

    // Static layer: request once per key, then replay the ops into the
    // offscreen bitmap exactly like a built-in renderer.
    if (!this.sandboxStaticOps || this.sandboxStaticOpsKey !== key) {
      if (!this.sandboxPendingStatic) {
        this.sandboxPendingStatic = true;
        runner
          .renderStatic(this.sandboxFrame(frame))
          .then((ops) => {
            if (generation !== this.sandboxGeneration) return;
            this.sandboxStaticOps = ops;
            this.sandboxStaticOpsKey = key;
            this.sandboxAttempts = 0;
          })
          .catch((e) => this.failSandbox(e))
          .finally(() => {
            if (generation === this.sandboxGeneration) this.sandboxPendingStatic = false;
          });
      }
      if (!this.sandboxStaticOps) {
        this.replaySandboxDynamic();
        return;
      }
    }

    this.paintSandboxStatic();

    if (!this.sandboxPendingDynamic) {
      this.sandboxPendingDynamic = true;
      runner
        .renderDynamic(this.sandboxFrame(frame))
        .then((ops) => {
          if (generation !== this.sandboxGeneration) return;
          this.sandboxDynamicOps = ops;
          this.sandboxAttempts = 0;
        })
        .catch((e) => this.failSandbox(e))
        .finally(() => {
          if (generation === this.sandboxGeneration) this.sandboxPendingDynamic = false;
        });
    }

    this.replaySandboxDynamic();
  }

  /** Replay cached static ops into the offscreen bitmap (once per key). */
  private paintSandboxStatic(): void {
    if (!this.sandboxStaticOps) return;
    if (this.sandboxStaticBitmapKey === this.sandboxStaticOpsKey && this.staticCanvas) return;

    const w = Math.max(1, Math.round(this.cssW * this.dpr));
    const h = Math.max(1, Math.round(this.cssH * this.dpr));
    const canvas =
      this.createStaticCanvas?.(w, h) ??
      (typeof OffscreenCanvas !== 'undefined'
        ? (new OffscreenCanvas(w, h) as unknown as GaugeCanvasLike)
        : null);
    if (!canvas) return;

    canvas.width = w;
    canvas.height = h;
    const sctx = canvas.getContext('2d');
    if (!sctx) return;
    sctx.setTransform(1, 0, 0, 1, 0, 0);
    sctx.scale(this.dpr, this.dpr);
    sctx.clearRect(0, 0, this.cssW, this.cssH);

    replayDrawOps(new CanvasSink(sctx, this.assets), this.sandboxStaticOps);
    this.staticCanvas = canvas;
    this.sandboxStaticBitmapKey = this.sandboxStaticOpsKey;
  }

  private replaySandboxDynamic(): void {
    if (this.staticCanvas) {
      this.ctx.drawImage(
        this.staticCanvas as unknown as CanvasImageSource,
        0,
        0,
        this.cssW,
        this.cssH,
      );
    }
    if (this.sandboxDynamicOps.length > 0) {
      replayDrawOps(new CanvasSink(this.ctx, this.assets), this.sandboxDynamicOps);
    }
  }

  // --- face artwork ---------------------------------------------------------

  /**
   * Resolve and draw `style.face.image` from the gauge's own assets.
   *
   * The image is drawn into the largest centred square of the component, so a
   * square face illustration aligns with a circular renderer regardless of the
   * gauge box's aspect. Renderers that honour `face.image` skip their own face
   * fill, letting the artwork show through; the host draws it for built-in and
   * sandboxed renderers alike.
   */
  private drawFaceImage(): void {
    const id = this.style.face.image;
    if (!id) return;
    const img = this.assets.get(id);
    if (!img) return;
    const side = Math.min(this.cssW, this.cssH);
    this.ctx.drawImage(img, (this.cssW - side) / 2, (this.cssH - side) / 2, side, side);
  }

  // --- assets ---------------------------------------------------------------

  private createAssetCache(gauge: GaugeFile): AssetCache {
    // A decode finishing mid-frame must repaint the layer it was missing
    // from, so every landing invalidates the static bitmap.
    return new AssetCache(gauge.assets, () => this.invalidateStatic());
  }

  // --- lamp state -----------------------------------------------------------

  /**
   * Evaluate the lamp rule against the **raw** channel value.
   *
   * Smoothing is deliberately bypassed: a warning light that lags its sensor
   * because someone picked the "heavy" preset is a safety defect, not a
   * style. `motion.jitter` still applies, as a hysteresis band on the flip,
   * so a signal dithering on the threshold cannot make the lamp chatter.
   */
  private updateLamp(raw: number | undefined, nowMs: number): void {
    const previous = this.lamp.on;
    let on: boolean;

    if (raw === undefined) {
      // Fail-safe: no data means the lamp is out, never lit.
      on = false;
    } else if (this.gauge.data.on_when) {
      on = this.evaluateOnWhen(raw, this.gauge.data.on_when, previous);
    } else {
      // Historical `led` rule — lit above the range midpoint — so gauges
      // authored before `on_when` existed keep their exact behaviour.
      on = rangePct(this.values.zone, this.gauge.data) >= 0.5;
    }

    const { blink } = this.motion;
    const blinking = on && blink.enabled;
    let phase = 0;
    if (blinking) {
      const cycle = (nowMs + blink.phaseMs) % blink.periodMs;
      phase = (cycle < 0 ? cycle + blink.periodMs : cycle) / blink.periodMs;
    }
    const visible = on && (!blinking || phase < blink.duty);
    this.lamp = { on, blinking, visible, phase };
  }

  private evaluateOnWhen(raw: number, rule: OnWhen, previous: boolean): boolean {
    const threshold = rule.value ?? 0;
    const base = compare(raw, rule.op, threshold);
    const result = rule.invert ? !base : base;

    // Discrete comparisons have no meaningful boundary to damp.
    const damped = rule.op !== 'eq' && rule.op !== 'neq';
    const jitter = this.motion.jitter;
    if (damped && jitter > 0 && Number.isFinite(threshold)) {
      if (Math.abs(raw - threshold) <= jitter) return previous;
    }
    return result;
  }

  private failSandbox(reason: unknown): void {
    const message = reason instanceof Error ? reason.message : String(reason);
    this.teardownSandbox();
    this.sandboxFailed = true;
    this.sandboxErrorMessage = message;
    this.sandboxAttempts += 1;
    this.sandboxRetryAt =
      this.lastNow + (this.sandboxAttempts === 1 ? 1200 : 5000 * this.sandboxAttempts);
  }

  /** Release sandbox workers and caches (call on unmount). */
  dispose(): void {
    this.teardownSandbox();
    this.assets.dispose();
  }

  private teardownSandbox(): void {
    this.sandboxGeneration += 1;
    if (this.sandboxRunner) {
      try {
        this.sandboxRunner.dispose();
      } catch {
        // Already disposed.
      }
    }
    this.sandboxRunner = null;
    this.sandboxFailed = false;
    this.sandboxErrorMessage = null;
    this.sandboxStaticOps = null;
    this.sandboxStaticOpsKey = '';
    this.sandboxStaticBitmapKey = '';
    this.sandboxDynamicOps = [];
    this.sandboxPendingStatic = false;
    this.sandboxPendingDynamic = false;
    this.staticCanvas = null;
    this.staticKey = '';
  }

  private ensureStatic(frame: RenderFrame): void {
    const key = staticKeyOf(frame, this.dpr, this.renderer.id);
    if (key === this.staticKey && this.staticCanvas) return;

    const w = Math.max(1, Math.round(this.cssW * this.dpr));
    const h = Math.max(1, Math.round(this.cssH * this.dpr));
    const canvas =
      this.createStaticCanvas?.(w, h) ??
      (typeof OffscreenCanvas !== 'undefined'
        ? (new OffscreenCanvas(w, h) as unknown as GaugeCanvasLike)
        : null);
    if (!canvas) return;

    canvas.width = w;
    canvas.height = h;
    const sctx = canvas.getContext('2d');
    if (!sctx) return;
    sctx.setTransform(1, 0, 0, 1, 0, 0);
    sctx.scale(this.dpr, this.dpr);
    sctx.clearRect(0, 0, this.cssW, this.cssH);
    sctx.imageSmoothingEnabled = true;
    sctx.imageSmoothingQuality = 'high';

    this.renderer.drawStatic?.(frame, new CanvasSink(sctx, this.assets));
    this.staticCanvas = canvas;
    this.staticKey = key;
  }
}

/** One comparison from `OnWhen`, before inversion. */
function compare(value: number, op: OnWhen['op'], threshold: number): boolean {
  switch (op) {
    case 'truthy':
      return value !== 0;
    case 'gt':
      return value > threshold;
    case 'gte':
      return value >= threshold;
    case 'lt':
      return value < threshold;
    case 'lte':
      return value <= threshold;
    case 'eq':
      return value === threshold;
    case 'neq':
      return value !== threshold;
    default:
      return false;
  }
}

/**
 * Stable hash of everything `drawStatic` can read. Style/data/name change
 * → re-render; frame-to-frame value changes don't.
 */function staticKeyOf(frame: RenderFrame, dpr: number, rendererId: string): string {
  const payload = JSON.stringify([
    rendererId,
    frame.width,
    frame.height,
    dpr,
    frame.style,
    frame.data,
    frame.name,
  ]);
  // djb2 — cheap, deterministic, collision-irrelevant here.
  let hash = 5381;
  for (let i = 0; i < payload.length; i++) {
    hash = ((hash << 5) + hash + payload.charCodeAt(i)) | 0;
  }
  return `${payload.length}:${hash}`;
}
