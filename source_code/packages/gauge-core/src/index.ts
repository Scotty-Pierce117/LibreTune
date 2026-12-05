/**
 * `@libretune/gauge-core` — the framework-independent gauge engine.
 *
 * Public surface. Zero React, zero Tauri: the app binds this to its stores
 * and canvas hosts; the future standalone gauge app binds it to its own.
 * The ESLint `no-restricted-imports` rule in this package enforces the
 * boundary mechanically.
 *
 * Phase 0 (extraction): the pre-existing painters, motion math, and model
 * moved here verbatim, plus the new `DrawSink` foundation (immediate
 * canvas backend, recording backend, replay) and the golden op-stream
 * harness. Later phases replace the TS-derived model and move rendering
 * onto DrawSink — see the gauge-overhaul plan for the roadmap.
 */

// --- model (Phase-0: TS-derived gauge config, frozen verbatim) ---
export type { TsColor, TsGaugeConfig, GaugePainter } from './model/gauge';
export {
  tsColorToRgba,
  tsColorToHex,
  SUPPORTED_GAUGE_PAINTERS,
} from './model/gauge';

// --- v2 gauge/dashboard model (generated from the Rust source of truth
//     via ts-rs; regenerate with `cargo test -p libretune-core
//     dash::v2::model::export_bindings`) ---
export type {
  GaugeFile,
  GaugeData,
  Range,
  RendererRef,
  StyleTokens,
  Palette,
  FaceStyle,
  FaceMaterial,
  BezelStyle,
  BezelKind,
  TickStyle,
  TickLabelPlacement,
  LabelStyle,
  NeedleStyle,
  NeedleShape,
  ReadoutStyle,
  TitleStyle,
  TitleTransform,
  TitlePosition,
  ZoneStyle,
  EffectStyle,
  LampStyle,
  ImageFit,
  FontRef,
  MotionSpec,
  MotionModel,
  MotionElements,
  SpikeSpec,
  BlinkSpec,
  OnWhen,
  OnWhenOp,
  Assets,
  FontAsset,
  ImageAsset,
  ImageKind,
  DashFile,
  DashDefaults,
  Page,
  Background,
  GaugeInstance,
  LayoutRect,
  Anchor,
} from './generated';
export {
  BUILTIN_RENDERERS,
  RENDERER_API,
  SCHEMA_VERSION,
} from './generated/constants';

// --- motion ---
export {
  emaStep,
  isSpike,
  staggerSlotForChannel,
  EMA_TAU_MS,
  SPIKE_RANGE_FRACTION,
  SPIKE_FLASH_MS,
  STAGGER_SLOTS,
} from './motion/ema';
export { seedPeak, nextPeakState, type PeakState } from './motion/peakTracking';

// --- painters ---
export {
  painterRegistry,
  registerPainter,
  ensurePaintersRegistered,
  type Painter,
  type PainterContext,
  type RealtimeAccess,
} from './painters';

// --- motion engine (Phase 2: resolved motion + integrators) ---
export {
  stepMotion,
  simulateMotion,
  isSettled,
  settle,
  createMotionState,
  MAX_FRAME_GAP_MS,
} from './motion/step';
export type { SimulationOptions, SimulationResult } from './motion/step';
export type { MotionState, ResolvedElementMotion, ResolvedMotion } from './motion/types';
export { FEEL_PRESETS, FAMILY_MOTION_DEFAULTS, feelPreset } from './motion/presets';
export type { FeelPreset } from './motion/presets';

// --- style + cascade (Phase 2: family defaults, presets, resolution) ---
export { familyOfRenderer, RENDERER_FAMILY, FAMILY_STYLE_DEFAULTS } from './style/families';
export type { GaugeFamily } from './style/families';
export { resolveGauge, resolveStyle, resolveMotion } from './style/resolve';
export type {
  CascadeInput,
  CascadeLayer,
  LayerDefaults,
  MotionDiagnostic,
  Provenance,
  ResolvedGauge,
  ResolvedMotionResult,
  ResolvedStyleResult,
} from './style/resolve';
export type { ResolvedFont, ResolvedPalette, ResolvedStyle } from './style/types';

// --- built-in renderers + host (Phase 3) ---
export {
  RENDERERS,
  getRenderer,
  FALLBACK_RENDERER,
} from './render';
export type {
  GaugeRenderer,
  GaugeValues,
  RenderFrame,
  ZoneLevel,
} from './render/types';
export { GaugeHost } from './host/gaugeHost';
export type {
  GaugeCanvasLike,
  ChannelSource,
  GaugeHostOptions,
} from './host/gaugeHost';
export {
  createTestSignal,
  TEST_SIGNAL_LABELS,
  type TestSignal,
  type TestSignalKind,
  type TestSignalOptions,
} from './host/testSignals';

// --- sandbox foundation (Phase 5) ---
export {
  MAX_RENDERER_SOURCE_BYTES,
  MAX_OPS_PER_FRAME,
  RENDER_TIMEOUT_MS,
  MAX_CONSECUTIVE_OVERRUNS,
  RENDERER_API_VERSION,
} from './sandbox/limits';
export {
  validatePainterSource,
  FORBIDDEN_GLOBALS,
  FORBIDDEN_MEMBERS,
  type SandboxDiagnostic,
  type SandboxValidation,
} from './sandbox/validate';
export { PAINTER_API_REFERENCE } from './sandbox/apiReference';
export type {
  SandboxRequest,
  SandboxInitRequest,
  SandboxRenderRequest,
  SandboxRenderResponse,
  SandboxInitResponse,
  SandboxError,
  SandboxFrame,
} from './sandbox/protocol';
export {
  SandboxedRenderer,
  type SandboxRunner,
  type SandboxWorker,
  type SandboxedRendererOptions,
} from './sandbox/executor';

// --- drawing API (the target surface for all renderers) ---
export type {
  DrawSink,
  TextSpec,
  ShadowSpec,
  PaintStyle,
  Gradient,
  ColorStop,
  TextAlign,
  TextBaseline,
} from './draw/sink';
export { CanvasSink } from './draw/canvas';
export { RecordingSink, replayDrawOps, type DrawOp } from './draw/record';

// --- drawing helpers shared by the built-in painters (public for
//     renderer authors; superseded by DrawSink over time) ---
export {
  roundRect,
  steadyValueText,
  lightenColor,
  darkenColor,
  createMetallicGradient,
} from './draw/drawUtils';

// --- golden harness (used by CI and by future renderer acceptance tests) ---
export { createRecordingContext, type RecordedCtxOp } from './golden/recordingContext';
export { makeGaugeConfig, makeGoldenRealtime, makeGoldenPainterContext } from './golden/fixtures';
