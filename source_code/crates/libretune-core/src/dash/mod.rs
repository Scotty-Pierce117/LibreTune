//! Gauge/dashboard formats.
//!
//! `v2` is LibreTune's own JSON gauge/dashboard format (`.ltgauge` /
//! `.ltdash`, `schema_version: 2`) — the only supported format. The legacy
//! TunerStudio-derived XML model was removed with the gauge-overhaul
//! frontend swap; old `.ltdash.xml` files are intentionally not read.

pub mod v2;
