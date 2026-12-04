//! JSON Schema generation for the v2 model.
//!
//! The schemas are the AI-facing contract (Phase 6 attaches them to the
//! assistant's tool definitions; the MCP server can serve them too), so
//! they must be *strict*: `schemars` does not translate serde's
//! `deny_unknown_fields`, and a model that invents a key against a
//! permissive schema gets a confusing parse error instead of a schema
//! violation. [`harden`] walks the generated schema and sets
//! `additionalProperties: false` on every object that declares
//! `properties`, restoring the strictness the parser enforces.

use schemars::schema_for;
use serde_json::Value;

use super::model::{DashFile, GaugeFile};

/// JSON Schema for `.ltgauge` files (strict — no additional properties).
/// The schemars `Schema` is converted to `serde_json::Value` so the walker
/// below can harden it generically; conversion of a generated schema is
/// infallible.
pub fn gauge_schema() -> Value {
    harden(schema_value::<GaugeFile>())
}

/// JSON Schema for `.ltdash` files (strict).
pub fn dash_schema() -> Value {
    harden(schema_value::<DashFile>())
}

fn schema_value<T: schemars::JsonSchema>() -> Value {
    serde_json::to_value(schema_for!(T)).expect("generated schema serializes to JSON")
}

fn harden(mut schema: Value) -> Value {
    harden_node(&mut schema);
    schema
}

fn harden_node(node: &mut Value) {
    let Some(obj) = node.as_object_mut() else {
        return;
    };
    // Only object schemas with declared properties get locked down —
    // oneOf/anyOf wrappers and primitives are left alone.
    if obj.contains_key("properties") {
        obj.insert("additionalProperties".into(), Value::Bool(false));
    }
    for (_, child) in obj.iter_mut() {
        harden_node(child);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dash::v2::defaults;

    #[test]
    fn schemas_generate_and_are_strict() {
        let g = gauge_schema();
        let d = dash_schema();

        // The roots are object schemas with locked-down properties, and the
        // walker reaches the `$defs` subschemas where the real vocabulary
        // lives (schemars 1.x emits `$ref`s into `$defs`).
        assert_eq!(g["additionalProperties"], serde_json::json!(false));
        assert_eq!(d["additionalProperties"], serde_json::json!(false));
        assert_eq!(
            g["$defs"]["RendererRef"]["additionalProperties"],
            serde_json::json!(false)
        );
        assert_eq!(
            g["$defs"]["MotionSpec"]["additionalProperties"],
            serde_json::json!(false)
        );
        assert!(g["$defs"]["RendererRef"]["properties"]["id"].is_object());
        assert!(g["$defs"]["MotionSpec"]["properties"]["elements"].is_object());
        assert!(d["properties"]["pages"]["items"]["$ref"].is_string());
        assert!(d["$defs"]["Page"]["properties"]["items"].is_object());

        // Enum vocabulary renders as string enums with snake_case names.
        assert_eq!(
            g["$defs"]["MotionModel"]["enum"],
            serde_json::json!(["instant", "ema", "spring"])
        );
    }

    #[test]
    fn default_gauges_conform_to_the_hardened_schema() {
        // A generated document must satisfy the schema it was generated
        // from — a cheap canary that harden() didn't break anything.
        let schema = gauge_schema();
        for gauge in defaults::default_gauges() {
            let doc = serde_json::to_value(&gauge).unwrap();
            assert!(
                check(&schema, &schema, &doc, ""),
                "gauge {} failed the generated schema",
                gauge.id
            );
        }
    }

    /// Minimal JSON-Schema subset check: `$defs` refs, declared
    /// `properties`, `additionalProperties: false` strictness, and basic
    /// `type` matching. Good enough as a canary; not a validator.
    fn check(root: &Value, schema: &Value, doc: &Value, path: &str) -> bool {
        // Resolve local refs so the walk actually reaches $defs schemas.
        if let Some(r) = schema.get("$ref").and_then(|v| v.as_str()) {
            if let Some(name) = r.strip_prefix("#/$defs/") {
                return check(root, &root["$defs"][name], doc, path);
            }
        }
        if let Some(props) = schema.get("properties").and_then(|p| p.as_object()) {
            let Some(obj) = doc.as_object() else {
                return false;
            };
            for (key, sub) in props {
                if let Some(value) = obj.get(key) {
                    if !check(root, sub, value, &format!("{path}.{key}")) {
                        eprintln!("check failed at {path}.{key}");
                        return false;
                    }
                }
            }
            // Strictness: every present key must be declared.
            if schema.get("additionalProperties") == Some(&serde_json::json!(false)) {
                for key in obj.keys() {
                    if !props.contains_key(key) {
                        eprintln!("undeclared key at {path}: {key}");
                        return false;
                    }
                }
            }
            return true;
        }
        if let Some(tyv) = schema.get("type") {
            // schemars renders `Option<T>` as a tuple type ("type":
            // ["number", "null"]) — any listed type may match.
            let ok = match tyv {
                Value::String(ty) => type_matches(ty, doc),
                Value::Array(types) => types
                    .iter()
                    .filter_map(|t| t.as_str())
                    .any(|t| type_matches(t, doc)),
                _ => false,
            };
            if !ok {
                eprintln!("type mismatch at {path}: expected {tyv}, got {doc}");
            }
            return ok;
        }
        if let Some(branches) = schema.get("oneOf").or_else(|| schema.get("anyOf")) {
            if let Some(arr) = branches.as_array() {
                return arr.iter().any(|b| check(root, b, doc, path));
            }
        }
        true
    }

    fn type_matches(ty: &str, doc: &Value) -> bool {
        match (ty, doc) {
            ("object", Value::Object(_)) => true,
            ("array", Value::Array(_)) => true,
            ("string", Value::String(_)) => true,
            ("number", Value::Number(_)) => true,
            ("integer", Value::Number(n)) => n.is_u64() || n.is_i64(),
            ("boolean", Value::Bool(_)) => true,
            ("null", Value::Null) => true,
            _ => false,
        }
    }
}
