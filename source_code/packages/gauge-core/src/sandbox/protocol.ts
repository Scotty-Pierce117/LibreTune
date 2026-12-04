/**
 * Worker protocol for custom renderers.
 *
 * The sandbox runs painter source in a dedicated worker and returns a draw
 * op stream; the main thread replays it through `replayDrawOps`. Keeping
 * the protocol here (pure types) means the worker, the host and the tests
 * all agree on the wire shape even before the worker itself is wired in.
 */

import type { DrawOp } from '../draw/record';
import type { GaugeData } from '../generated/GaugeData';
import type { GaugeValues, LampState, ZoneLevel } from '../render/types';
import type { ResolvedStyle } from '../style/types';

/** Sent once per gauge/worker when the source changes. */
export interface SandboxInitRequest {
  kind: 'init';
  /** Renderer source (already passed `validatePainterSource`). */
  source: string;
  /** API version the source was written against. */
  api: string;
}

/** Sent once per frame. */
export interface SandboxRenderRequest {
  kind: 'render';
  frameId: number;
  width: number;
  height: number;
  style: ResolvedStyle;
  data: GaugeData;
  name: string;
  values: GaugeValues;
  peakValue: number | null;
  /** Recent samples for time-series painters. */
  history: number[];
  /** Threshold level of the current needle value. */
  zone: ZoneLevel;
  /** True while a transient-spike flash is active. */
  spikeActive: boolean;
  /** Lamp state, so a lamp painter never re-derives the rule. */
  lamp: LampState;
  /**
   * Asset ids embedded in the gauge. Painters draw artwork with
   * `sink.drawImageAsset(id, …)`; this list is what they may name.
   */
  assets: string[];
  /** True when only the static layer needs redrawing. */
  phase: 'static' | 'dynamic';
}

export type SandboxRequest = SandboxInitRequest | SandboxRenderRequest;

/** Frame inputs without the protocol envelope (what runners receive). */
export type SandboxFrame = Omit<SandboxRenderRequest, 'kind' | 'frameId' | 'phase'>;

export interface SandboxError {
  message: string;
  line?: number;
  column?: number;
}

/** Worker → main thread. */
export interface SandboxRenderResponse {
  kind: 'rendered';
  frameId: number;
  ops: DrawOp[];
  /** Wall-clock time spent inside the worker for this frame. */
  elapsedMs: number;
  error?: SandboxError;
}

/** Worker failed to initialise (syntax error, forbidden API, throw at load). */
export interface SandboxInitResponse {
  kind: 'init';
  ok: boolean;
  error?: SandboxError;
}
