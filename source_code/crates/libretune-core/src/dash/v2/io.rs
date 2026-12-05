//! JSON IO for the v2 gauge/dashboard files (`.ltgauge`, `.ltdash`).
//!
//! Reads are two-phase: parse to `serde_json::Value` first (cheap structural
//! check + version gate via [`super::migrate`]), then deserialize with
//! `serde_path_to_error` so a bad field reports as
//! `data.range: missing field \`max\`` instead of a bare serde message.
//! `deny_unknown_fields` on every model struct means unknown keys are
//! errors, never silently swallowed.
//!
//! Writes are pretty-printed (2-space, git-diffable) and atomic via
//! `tempfile` (write to sibling temp file, then rename over the target —
//! `MOVEFILE_REPLACE_EXISTING` semantics on Windows).

use std::fs;
use std::path::Path;

use super::migrate;
use super::model::{DashFile, GaugeFile};
use super::validate::{validate_dash, validate_gauge, ValidationReport};

/// Errors from v2 file IO. Field paths come from `serde_path_to_error`.
#[derive(Debug, thiserror::Error)]
pub enum V2Error {
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),
    #[error("{path}: {message}")]
    Parse { path: String, message: String },
    #[error("unsupported schema_version {found}; this build reads version {supported}")]
    UnsupportedVersion { found: u32, supported: u32 },
    #[error("validation failed: {}", list_errors(.0))]
    Validation(ValidationReport),
}

fn list_errors(report: &ValidationReport) -> String {
    report
        .errors
        .iter()
        .map(|f| format!("{}: {}", f.path, f.message))
        .collect::<Vec<_>>()
        .join("; ")
}

impl From<migrate::MigrateError> for V2Error {
    fn from(e: migrate::MigrateError) -> Self {
        match e {
            migrate::MigrateError::MissingVersion => V2Error::Parse {
                path: "schema_version".into(),
                message: "missing schema_version — every .ltgauge/.ltdash file must declare it"
                    .into(),
            },
            migrate::MigrateError::UnsupportedVersion { found, supported } => {
                V2Error::UnsupportedVersion { found, supported }
            }
        }
    }
}

// --- parse ------------------------------------------------------------------

/// Parse a `.ltgauge` JSON string into a [`GaugeFile`].
pub fn parse_gauge(json: &str) -> Result<GaugeFile, V2Error> {
    let value: serde_json::Value = serde_json::from_str(json).map_err(|e| V2Error::Parse {
        path: "<root>".into(),
        message: e.to_string(),
    })?;
    migrate::ensure_supported_version(&value)?;
    let mut de = serde_json::Deserializer::from_str(json);
    let gauge: GaugeFile =
        serde_path_to_error::deserialize(&mut de).map_err(|e| V2Error::Parse {
            path: display_path(e.path()),
            message: e.inner().to_string(),
        })?;
    Ok(gauge)
}

/// Parse a `.ltdash` JSON string into a [`DashFile`].
pub fn parse_dash(json: &str) -> Result<DashFile, V2Error> {
    let value: serde_json::Value = serde_json::from_str(json).map_err(|e| V2Error::Parse {
        path: "<root>".into(),
        message: e.to_string(),
    })?;
    migrate::ensure_supported_version(&value)?;
    let mut de = serde_json::Deserializer::from_str(json);
    let dash: DashFile = serde_path_to_error::deserialize(&mut de).map_err(|e| V2Error::Parse {
        path: display_path(e.path()),
        message: e.inner().to_string(),
    })?;
    Ok(dash)
}

/// `serde_path_to_error` renders an empty path as "." — map that to a
/// root marker for clearer messages.
fn display_path(path: &serde_path_to_error::Path) -> String {
    let s = path.to_string();
    if s.is_empty() || s == "." {
        "<root>".into()
    } else {
        s
    }
}

/// Parse **and** require zero validation errors. The strict form used by
/// import paths (a file that fails validation must not enter the library).
pub fn parse_and_validate_gauge(json: &str) -> Result<GaugeFile, V2Error> {
    let gauge = parse_gauge(json)?;
    let report = validate_gauge(&gauge);
    if report.is_ok() {
        Ok(gauge)
    } else {
        Err(V2Error::Validation(report))
    }
}

/// Parse **and** require zero validation errors (see
/// [`parse_and_validate_gauge`]).
pub fn parse_and_validate_dash(json: &str) -> Result<DashFile, V2Error> {
    let dash = parse_dash(json)?;
    let report = validate_dash(&dash);
    if report.is_ok() {
        Ok(dash)
    } else {
        Err(V2Error::Validation(report))
    }
}

// --- files ------------------------------------------------------------------

/// Read and parse a `.ltgauge` file. Validation findings are available
/// separately via [`validate_gauge`] — reading does not require validity.
pub fn read_gauge_file(path: &Path) -> Result<GaugeFile, V2Error> {
    let json = fs::read_to_string(path)?;
    parse_gauge(&json)
}

/// Read and parse a `.ltdash` file.
pub fn read_dash_file(path: &Path) -> Result<DashFile, V2Error> {
    let json = fs::read_to_string(path)?;
    parse_dash(&json)
}

/// Serialize a gauge to pretty JSON (includes trailing newline for clean
/// git diffs).
pub fn gauge_to_json(gauge: &GaugeFile) -> Result<String, V2Error> {
    let mut s = serde_json::to_string_pretty(gauge).map_err(|e| V2Error::Parse {
        path: "<root>".into(),
        message: e.to_string(),
    })?;
    s.push('\n');
    Ok(s)
}

/// Serialize a dashboard to pretty JSON.
pub fn dash_to_json(dash: &DashFile) -> Result<String, V2Error> {
    let mut s = serde_json::to_string_pretty(dash).map_err(|e| V2Error::Parse {
        path: "<root>".into(),
        message: e.to_string(),
    })?;
    s.push('\n');
    Ok(s)
}

/// Write a `.ltgauge` file atomically.
pub fn write_gauge_file(path: &Path, gauge: &GaugeFile) -> Result<(), V2Error> {
    write_pretty_atomic(path, &gauge_to_json(gauge)?)
}

/// Write a `.ltdash` file atomically.
pub fn write_dash_file(path: &Path, dash: &DashFile) -> Result<(), V2Error> {
    write_pretty_atomic(path, &dash_to_json(dash)?)
}

fn write_pretty_atomic(path: &Path, contents: &str) -> Result<(), V2Error> {
    let mut tmp = tempfile::NamedTempFile::new_in(
        path.parent()
            .filter(|p| !p.as_os_str().is_empty())
            .unwrap_or_else(|| Path::new(".")),
    )?;
    use std::io::Write as _;
    tmp.write_all(contents.as_bytes())?;
    tmp.flush()?;
    // persist() renames over the target atomically where the platform
    // allows (POSIX rename; MoveFileEx on Windows).
    tmp.persist(path).map_err(|e| V2Error::Io(e.error))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dash::v2::model::{
        GaugeData, GaugeInstance, LayoutRect, Page, Range, RendererRef, StyleTokens, SCHEMA_VERSION,
    };

    fn sample_gauge() -> GaugeFile {
        GaugeFile {
            schema_version: SCHEMA_VERSION,
            id: "01J8DASHRPM000000000000000".into(),
            name: "RPM".into(),
            data: GaugeData {
                channel: "rpm".into(),
                fallbacks: vec![],
                units: Some("rpm".into()),
                range: Range {
                    min: 0.0,
                    max: 8000.0,
                },
                warn: Some(6500.0),
                crit: Some(7400.0),
                low_warn: None,
                low_crit: None,
                on_when: None,
                digits: 0,
                peak_hold: None,
                enabled_condition: None,
            },
            renderer: RendererRef {
                id: "analog-dial".into(),
                source: None,
                api: None,
            },
            style: StyleTokens::default(),
            motion: crate::dash::v2::model::MotionSpec::default(),
            assets: crate::dash::v2::model::Assets::default(),
        }
    }

    #[test]
    fn gauge_roundtrip_through_disk() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("rpm.ltgauge");
        let gauge = sample_gauge();

        write_gauge_file(&path, &gauge).unwrap();
        let back = read_gauge_file(&path).unwrap();
        assert_eq!(back, gauge);

        // Pretty + trailing newline, per the format contract.
        let text = std::fs::read_to_string(&path).unwrap();
        assert!(text.ends_with('\n'));
        assert!(text.contains("  \"schema_version\": 2"));
    }

    #[test]
    fn unset_layers_are_omitted_from_json() {
        let json = gauge_to_json(&sample_gauge()).unwrap();
        assert!(!json.contains("\"style\""));
        assert!(!json.contains("\"motion\""));
        assert!(!json.contains("\"assets\""));
    }

    #[test]
    fn dash_roundtrip_and_nested_paths() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("basic.ltdash");
        let dash = DashFile {
            schema_version: SCHEMA_VERSION,
            name: "Basic".into(),
            defaults: None,
            pages: vec![Page {
                id: "main".into(),
                name: "Main".into(),
                background: None,
                items: vec![GaugeInstance {
                    gauge_ref: "01J8DASHRPM000000000000000".into(),
                    layout: LayoutRect {
                        x: 0.05,
                        y: 0.08,
                        w: 0.4,
                        h: 0.45,
                    },
                    anchor: Some(crate::dash::v2::model::Anchor::Center),
                    z: 0,
                    channel_override: None,
                    style_overrides: Some(StyleTokens {
                        palette: Some(crate::dash::v2::model::Palette {
                            needle: Some("#ff2d55".into()),
                            ..Default::default()
                        }),
                        ..Default::default()
                    }),
                    motion_overrides: None,
                    enabled_condition: None,
                }],
            }],
            assets: crate::dash::v2::model::Assets::default(),
        };

        write_dash_file(&path, &dash).unwrap();
        let back = read_dash_file(&path).unwrap();
        assert_eq!(back, dash);
        assert_eq!(
            back.pages[0].items[0]
                .style_overrides
                .as_ref()
                .unwrap()
                .palette
                .as_ref()
                .unwrap()
                .needle
                .as_deref(),
            Some("#ff2d55")
        );
    }

    #[test]
    fn unknown_keys_are_errors_with_paths() {
        let json = r#"{
            "schema_version": 2,
            "id": "01J8DASHRPM000000000000000",
            "name": "RPM",
            "data": { "channel": "rpm", "range": { "min": 0, "max": 8000 }, "diggits": 1 },
            "renderer": { "id": "analog-dial" }
        }"#;
        let err = parse_gauge(json).unwrap_err();
        match err {
            V2Error::Parse { path, message } => {
                assert!(path.contains("data"), "path was: {path}");
                assert!(message.contains("diggits"), "message was: {message}");
            }
            other => panic!("expected Parse error, got: {other}"),
        }
    }

    #[test]
    fn wrong_version_is_rejected_with_version_info() {
        let json = r#"{
            "schema_version": 3,
            "id": "01J8DASHRPM000000000000000",
            "name": "RPM",
            "data": { "channel": "rpm", "range": { "min": 0, "max": 8000 } },
            "renderer": { "id": "analog-dial" }
        }"#;
        let err = parse_gauge(json).unwrap_err();
        match err {
            V2Error::UnsupportedVersion { found, supported } => {
                assert_eq!((found, supported), (3, SCHEMA_VERSION));
            }
            other => panic!("expected UnsupportedVersion, got: {other}"),
        }
    }

    #[test]
    fn missing_version_is_rejected() {
        let json = r#"{ "id": "01J8DASHRPM000000000000000" }"#;
        assert!(matches!(
            parse_gauge(json).unwrap_err(),
            V2Error::Parse { .. }
        ));
    }

    #[test]
    fn strict_parse_rejects_invalid_files() {
        let mut gauge = sample_gauge();
        gauge.data.range = Range {
            min: 8000.0,
            max: 0.0,
        };
        let json = gauge_to_json(&gauge).unwrap();
        assert!(matches!(
            parse_and_validate_gauge(&json).unwrap_err(),
            V2Error::Validation(_)
        ));
    }
}
