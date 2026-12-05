/**
 * Sandbox budgets — the guard rails for AI-authored / hand-written
 * renderer scripts.
 *
 * These numbers are deliberately conservative and mirrored by the Rust
 * model (`MAX_RENDERER_SOURCE_BYTES`); the AI proposal path and the import
 * path both reject anything outside them before a gauge can enter the
 * library.
 */

/** Hard cap on inline renderer source (bytes, UTF-8). Mirrors Rust. */
export const MAX_RENDERER_SOURCE_BYTES = 64 * 1024;

/** Maximum draw operations a custom renderer may emit per frame. */
export const MAX_OPS_PER_FRAME = 2000;

/** Wall-clock budget for one custom renderer frame, in ms. */
export const RENDER_TIMEOUT_MS = 250;

/** How many consecutive budget overruns before the host degrades the gauge. */
export const MAX_CONSECUTIVE_OVERRUNS = 3;

/** Renderer API version custom sources must declare. */
export const RENDERER_API_VERSION = 'ltgauge-draw/1';
