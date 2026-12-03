//! `schema_version` gate and (future) migration chain.
//!
//! v2 is the *first* JSON version — the pre-overhaul `.ltdash.xml` format
//! is deliberately unreadable (its reader is deleted in Phase 3 with the
//! rest of the TS-shaped model). When v3 lands, `migrate_value` grows a
//! real step-by-step chain here and older files keep loading; until then
//! anything that is not exactly 2 is a clean, explicit error.

use serde_json::Value;

use super::model::SCHEMA_VERSION;

#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub enum MigrateError {
    #[error("missing schema_version — every .ltgauge/.ltdash file must declare it")]
    MissingVersion,
    #[error(
        "unsupported schema_version {found}; this build reads version {supported} \
         (older formats are intentionally not carried over)"
    )]
    UnsupportedVersion { found: u32, supported: u32 },
}

/// Verify a pre-parsed document declares a schema version this build can
/// read. Future migrations hook in here before the typed parse.
pub fn ensure_supported_version(value: &Value) -> Result<u32, MigrateError> {
    let Some(found) = value.get("schema_version").and_then(Value::as_u64) else {
        return Err(MigrateError::MissingVersion);
    };
    let found = u32::try_from(found).map_err(|_| MigrateError::UnsupportedVersion {
        found: u32::MAX,
        supported: SCHEMA_VERSION,
    })?;
    if found == SCHEMA_VERSION {
        Ok(found)
    } else {
        Err(MigrateError::UnsupportedVersion {
            found,
            supported: SCHEMA_VERSION,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn version_two_passes() {
        let v = serde_json::json!({ "schema_version": 2 });
        assert_eq!(ensure_supported_version(&v).unwrap(), 2);
    }

    #[test]
    fn other_versions_fail_explicitly() {
        let v = serde_json::json!({ "schema_version": 1 });
        assert_eq!(
            ensure_supported_version(&v).unwrap_err(),
            MigrateError::UnsupportedVersion {
                found: 1,
                supported: SCHEMA_VERSION
            }
        );
        let v = serde_json::json!({ "schema_version": 99 });
        assert_eq!(
            ensure_supported_version(&v).unwrap_err(),
            MigrateError::UnsupportedVersion {
                found: 99,
                supported: SCHEMA_VERSION
            }
        );
    }

    #[test]
    fn missing_version_fails() {
        let v = serde_json::json!({ "id": "01J8DASHRPM00000000000000" });
        assert_eq!(
            ensure_supported_version(&v).unwrap_err(),
            MigrateError::MissingVersion
        );
    }
}
