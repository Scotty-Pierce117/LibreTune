//! Fixture dashboards must stay renderable.
//!
//! Every `.ltdash` under `packages/gauge-core/fixtures/dashboards/` is checked
//! the way the app would read it: parse with [`read_dash_file`], validate with
//! [`validate_dash`], then resolve and validate every gauge it references from
//! the sibling `gauges/` directory. A fixture that drifts out of the schema —
//! or a dashboard that points at a gauge file nobody committed — fails here
//! instead of at render time.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

use libretune_core::dash::v2::{read_dash_file, read_gauge_file, validate_dash, validate_gauge};

/// `<repo>/packages/gauge-core/fixtures/dashboards`
fn fixtures_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("..")
        .join("..")
        .join("packages")
        .join("gauge-core")
        .join("fixtures")
        .join("dashboards")
}

/// Depth-first collection of every `.ltdash` under `dir`.
fn collect_dashes(dir: &Path, out: &mut Vec<PathBuf>) {
    let entries = std::fs::read_dir(dir).unwrap_or_else(|e| panic!("read {}: {e}", dir.display()));
    for entry in entries {
        let path = entry.expect("directory entry").path();
        if path.is_dir() {
            collect_dashes(&path, out);
        } else if path.extension().and_then(|e| e.to_str()) == Some("ltdash") {
            out.push(path);
        }
    }
}

#[test]
fn every_fixture_dashboard_and_its_gauges_validate() {
    let root = fixtures_root();
    assert!(
        root.is_dir(),
        "fixture root missing: {} (CARGO_MANIFEST_DIR is {})",
        root.display(),
        env!("CARGO_MANIFEST_DIR")
    );

    let mut dashes = Vec::new();
    collect_dashes(&root, &mut dashes);
    dashes.sort();
    assert!(
        !dashes.is_empty(),
        "no .ltdash fixtures found under {}",
        root.display()
    );

    for dash_path in dashes {
        let dash = read_dash_file(&dash_path)
            .unwrap_or_else(|e| panic!("parse {}: {e}", dash_path.display()));
        let report = validate_dash(&dash);
        assert!(
            report.is_ok(),
            "{} failed validation: {:?}",
            dash_path.display(),
            report.errors
        );
        assert!(
            report.warnings.is_empty(),
            "{} raised validation warnings (fixtures are exemplars): {:?}",
            dash_path.display(),
            report.warnings
        );

        // Gauges live next to the dashboard, in `gauges/`.
        let gauge_dir = dash_path.parent().expect("dashboard parent").join("gauges");
        let mut gauges: HashMap<String, PathBuf> = HashMap::new();
        if gauge_dir.is_dir() {
            for entry in std::fs::read_dir(&gauge_dir).expect("read gauges directory") {
                let path = entry.expect("gauge directory entry").path();
                if path.extension().and_then(|e| e.to_str()) != Some("ltgauge") {
                    continue;
                }
                let gauge = read_gauge_file(&path)
                    .unwrap_or_else(|e| panic!("parse {}: {e}", path.display()));
                let report = validate_gauge(&gauge);
                assert!(
                    report.is_ok(),
                    "{} failed validation: {:?}",
                    path.display(),
                    report.errors
                );
                assert!(
                    report.warnings.is_empty(),
                    "{} raised validation warnings (fixtures are exemplars): {:?}",
                    path.display(),
                    report.warnings
                );
                assert!(
                    gauges.insert(gauge.id.clone(), path.clone()).is_none(),
                    "duplicate gauge id {} in {}",
                    gauge.id,
                    path.display()
                );
            }
        }

        for (page_index, page) in dash.pages.iter().enumerate() {
            for (item_index, item) in page.items.iter().enumerate() {
                assert!(
                    gauges.contains_key(&item.gauge_ref),
                    "{}: pages[{page_index}].items[{item_index}] references gauge {} \
                     but no .ltgauge in {} declares that id",
                    dash_path.display(),
                    item.gauge_ref,
                    gauge_dir.display()
                );
            }
        }
    }
}
