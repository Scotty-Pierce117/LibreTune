//! v2 gauge & dashboard format — see [`model`] for the format contract.

pub mod defaults;
pub mod io;
pub mod migrate;
pub mod model;
pub mod schema;
pub mod validate;

pub use defaults::{default_dashboards, default_gauges};
pub use io::{
    dash_to_json, gauge_to_json, parse_and_validate_dash, parse_and_validate_gauge, parse_dash,
    parse_gauge, read_dash_file, read_gauge_file, write_dash_file, write_gauge_file, V2Error,
};
pub use migrate::{ensure_supported_version, MigrateError};
pub use model::{
    new_id, BUILTIN_RENDERERS, MAX_RENDERER_SOURCE_BYTES, RENDERER_API, SCHEMA_VERSION,
};
pub use schema::{dash_schema, gauge_schema};
pub use validate::{
    is_valid_color, is_valid_ulid, validate_dash, validate_gauge, Finding, ValidationReport,
};
