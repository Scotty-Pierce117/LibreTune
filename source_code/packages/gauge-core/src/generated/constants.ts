// Hand-mirrored from `crates/libretune-core/src/dash/v2/model.rs` (ts-rs
// cannot export consts). The `generated_constants_ts_in_sync` test in that
// file fails when this one drifts — edit the Rust side first, then here.

/** File-format version this build reads and writes. */
export const SCHEMA_VERSION: number = 2;

/** Drawing API version AI-authored renderer scripts are written against. */
export const RENDERER_API: string = 'ltgauge-draw/1';

/**
 * The curated built-in renderer set (Phase 3 implements them; forkable by
 * id + inline source). AI-authored gauges may use any id but must carry
 * their own `source`.
 */
export const BUILTIN_RENDERERS: string[] = [
  'analog-dial',
  'tach',
  'arc-sweep',
  'round',
  'h-bar',
  'v-bar',
  'segmented-bar',
  'digital-readout',
  'trend',
  'histogram',
  'fuel-meter',
  'led',
];
