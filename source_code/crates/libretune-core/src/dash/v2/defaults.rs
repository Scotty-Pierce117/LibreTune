//! Default gauge library and dashboards for the v2 format.
//!
//! Replaces the TS-shaped `super::templates` dashboard builders. Defaults
//! use **fixed ULIDs** so regeneration is idempotent — a re-created
//! default dashboard always references the same gauge files, and a user
//! who deletes and restores defaults doesn't orphan their layouts.
//!
//! Content mirrors the three shipped dashboards (Basic / Tuning / Racing):
//! - 8 gauge definitions covering the curated renderer families;
//! - 3 dashboards referencing them by id with normalized layouts.
//!
//! Every structure built here must pass `validate_*` — asserted in tests
//! and treated as a build invariant: defaults are the first files users
//! and models open, and they teach the format by example.

use super::model::{
    Anchor, Assets, Background, DashDefaults, DashFile, FaceMaterial, GaugeData, GaugeFile,
    GaugeInstance, LayoutRect, MotionElements, MotionModel, MotionSpec, NeedleShape, Page, Palette,
    Range, ReadoutStyle, RendererRef, StyleTokens, TitlePosition, TitleTransform,
    BUILTIN_RENDERERS, SCHEMA_VERSION,
};

/// Deterministic ULID for a default gauge: `01J8DASH<tag>` zero-padded to
/// 26 Crockford base32 characters. Tags must avoid I, L, O, U (Crockford
/// excludes them).
fn default_ulid(tag: &str) -> String {
    let tag: String = tag.chars().filter(|c| c.is_ascii_alphanumeric()).collect();
    debug_assert!(tag.len() <= 18, "default ULID tag too long");
    format!(
        "01J8DASH{}{:0>width$}",
        tag,
        0,
        width = 26 - 8 - tag.len().min(18)
    )
}

/// Motion feel used by default needle gauges: critically-damped spring,
/// ~250 ms settle (ωn² = 300, ζ = 0.9), falling slightly slower than it
/// rises (car-like).
fn analog_motion() -> MotionSpec {
    MotionSpec {
        preset: Some("analog".into()),
        model: Some(MotionModel::Spring),
        stiffness: Some(300.0),
        damping_ratio: Some(0.9),
        fall_scale: Some(0.7),
        spike: Some(super::model::SpikeSpec {
            enabled: Some(true),
            fraction: Some(0.15),
            hold_ms: Some(400.0),
        }),
        elements: Some(MotionElements {
            value: Some(Box::new(MotionSpec {
                model: Some(MotionModel::Instant),
                ..Default::default()
            })),
            ..Default::default()
        }),
        ..Default::default()
    }
}

/// Fast-but-limited feel for bars (EMA with a slew cap).
fn bar_motion() -> MotionSpec {
    MotionSpec {
        model: Some(MotionModel::Ema),
        tau_ms: Some(80.0),
        max_slew: Some(3.0),
        ..Default::default()
    }
}

fn readout_motion() -> MotionSpec {
    MotionSpec {
        model: Some(MotionModel::Instant),
        ..Default::default()
    }
}

/// Dark, readable palette shared by all defaults — the "one glance" look.
fn default_palette(needle: &str) -> Palette {
    Palette {
        face: Some("#14181f".into()),
        face_accent: Some("#1d232e".into()),
        needle: Some(needle.into()),
        hub: Some("#3a4150".into()),
        trim: Some("#94a3b8".into()),
        label: Some("#cbd5e1".into()),
        value: Some("#e2e8f0".into()),
        warn: Some("#eab308".into()),
        crit: Some("#ef4444".into()),
        plate: Some("#0b0e13".into()),
        glow: Some("#ff2d55".into()),
    }
}

/// Call-site bundle for the default-gauge table below — keeps the helper
/// under clippy's argument limit and the table scannable.
struct GaugeSeed {
    tag: &'static str,
    name: &'static str,
    channel: &'static str,
    units: Option<&'static str>,
    min: f64,
    max: f64,
    digits: u32,
    renderer: &'static str,
}

fn gauge(seed: GaugeSeed, motion: MotionSpec) -> GaugeFile {
    debug_assert!(BUILTIN_RENDERERS.contains(&seed.renderer));
    GaugeFile {
        schema_version: SCHEMA_VERSION,
        id: default_ulid(seed.tag),
        name: seed.name.into(),
        data: GaugeData {
            channel: seed.channel.into(),
            fallbacks: vec![seed.channel.to_uppercase()],
            units: seed.units.map(Into::into),
            range: Range {
                min: seed.min,
                max: seed.max,
            },
            warn: None,
            crit: None,
            low_warn: None,
            low_crit: None,
            on_when: None,
            digits: seed.digits,
            peak_hold: None,
            enabled_condition: None,
        },
        renderer: RendererRef {
            id: seed.renderer.into(),
            source: None,
            api: None,
        },
        style: StyleTokens::default(),
        motion,
        assets: Assets::default(),
    }
}

/// The default gauge library (8 gauges). Order is the palette order in
/// the designer.
pub fn default_gauges() -> Vec<GaugeFile> {
    let mut gauges = vec![
        // RPM dial — the anchor gauge of every default dashboard.
        gauge(
            GaugeSeed {
                tag: "RPM",
                name: "RPM",
                channel: "rpm",
                units: Some("rpm"),
                min: 0.0,
                max: 8000.0,
                digits: 0,
                renderer: "analog-dial",
            },
            analog_motion(),
        ),
        // AFR readout.
        gauge(
            GaugeSeed {
                tag: "AFR",
                name: "AFR",
                channel: "afr",
                units: None,
                min: 10.0,
                max: 16.0,
                digits: 1,
                renderer: "digital-readout",
            },
            readout_motion(),
        ),
        // MAP horizontal bar.
        gauge(
            GaugeSeed {
                tag: "MAP",
                name: "MAP",
                channel: "map",
                units: Some("kPa"),
                min: 0.0,
                max: 250.0,
                digits: 0,
                renderer: "h-bar",
            },
            bar_motion(),
        ),
        // Coolant vertical bar.
        gauge(
            GaugeSeed {
                tag: "CTMP",
                name: "Coolant",
                channel: "clt",
                units: Some("°C"),
                min: -40.0,
                max: 120.0,
                digits: 0,
                renderer: "v-bar",
            },
            bar_motion(),
        ),
        // IAT vertical bar.
        gauge(
            GaugeSeed {
                tag: "ATMP",
                name: "Intake Air",
                channel: "iat",
                units: Some("°C"),
                min: -40.0,
                max: 80.0,
                digits: 0,
                renderer: "v-bar",
            },
            bar_motion(),
        ),
        // Battery voltage readout.
        gauge(
            GaugeSeed {
                tag: "BAT",
                name: "Battery",
                channel: "batteryVolt",
                units: Some("V"),
                min: 8.0,
                max: 16.0,
                digits: 1,
                renderer: "digital-readout",
            },
            readout_motion(),
        ),
        // Lambda trend line.
        gauge(
            GaugeSeed {
                tag: "WB",
                name: "Lambda",
                channel: "lambda",
                units: None,
                min: 0.65,
                max: 1.30,
                digits: 2,
                renderer: "trend",
            },
            readout_motion(),
        ),
        // Ignition advance readout.
        gauge(
            GaugeSeed {
                tag: "ADV",
                name: "Advance",
                channel: "advance",
                units: Some("°"),
                min: -10.0,
                max: 50.0,
                digits: 0,
                renderer: "digital-readout",
            },
            readout_motion(),
        ),
    ];

    // Thresholds and per-gauge styling, kept out of the `gauge` helper so
    // the table above stays scannable.
    fn by_tag<'a>(gauges: &'a mut [GaugeFile], tag: &str) -> &'a mut GaugeFile {
        gauges
            .iter_mut()
            .find(|g| g.id == default_ulid(tag))
            .unwrap_or_else(|| panic!("default gauge {tag} missing from the table above"))
    }
    {
        let rpm = by_tag(&mut gauges, "RPM");
        rpm.data.warn = Some(6500.0);
        rpm.data.crit = Some(7400.0);
        rpm.data.peak_hold = Some(true);
        rpm.style.palette = Some(default_palette("#ff2d55"));
        rpm.style.face = Some(super::model::FaceStyle {
            material: Some(FaceMaterial::Gradient),
            radius: None,
            inset: None,
            image: None,
        });
        rpm.style.needle = Some(super::model::NeedleStyle {
            shape: Some(NeedleShape::Blade),
            length: Some(0.85),
            width: Some(0.04),
            taper: Some(0.6),
            hub_radius: Some(0.1),
            glow: Some(0.4),
            shadow: Some(true),
            image: None,
        });
        rpm.style.title = Some(super::model::TitleStyle {
            font: None,
            size: Some(0.13),
            transform: Some(TitleTransform::Upper),
            position: Some(TitlePosition::Auto),
        });
        rpm.style.readout = Some(ReadoutStyle {
            font: None,
            size: Some(0.16),
            tabular: Some(true),
            plate: Some(true),
            plate_radius: Some(0.2),
            unit_inline: Some(true),
            align: Some(super::model::TextAlign::Center),
        });
    }
    {
        let afr = by_tag(&mut gauges, "AFR");
        afr.data.warn = Some(15.2);
        afr.data.crit = Some(15.5); // lean is the dangerous side
        afr.style.palette = Some(default_palette("#22c55e"));
    }
    {
        let map = by_tag(&mut gauges, "MAP");
        map.data.warn = Some(200.0);
        map.data.crit = Some(230.0);
        map.style.palette = Some(default_palette("#38bdf8"));
    }
    {
        let clt = by_tag(&mut gauges, "CTMP");
        clt.data.warn = Some(100.0);
        clt.data.crit = Some(110.0);
        clt.style.palette = Some(default_palette("#38bdf8"));
    }
    {
        let iat = by_tag(&mut gauges, "ATMP");
        iat.data.warn = Some(60.0);
        iat.data.crit = Some(70.0);
        iat.style.palette = Some(default_palette("#38bdf8"));
    }
    {
        let bat = by_tag(&mut gauges, "BAT");
        bat.data.low_warn = Some(12.0);
        bat.data.low_crit = Some(10.5);
        bat.style.palette = Some(default_palette("#22c55e"));
    }
    {
        let lam = by_tag(&mut gauges, "WB");
        lam.data.warn = Some(1.05);
        lam.style.palette = Some(default_palette("#22c55e"));
    }
    {
        let adv = by_tag(&mut gauges, "ADV");
        adv.style.palette = Some(default_palette("#eab308"));
    }

    gauges
}

fn page(id: &str, name: &str, items: Vec<GaugeInstance>) -> Page {
    Page {
        id: id.into(),
        name: name.into(),
        background: Some(Background {
            color: Some("#0b0e13".into()),
            image: None,
        }),
        items,
    }
}

fn item(
    gauge_tag: &str,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    anchor: Option<Anchor>,
    z: u32,
) -> GaugeInstance {
    GaugeInstance {
        gauge_ref: default_ulid(gauge_tag),
        layout: LayoutRect { x, y, w, h },
        anchor,
        z,
        channel_override: None,
        style_overrides: None,
        motion_overrides: None,
        enabled_condition: None,
    }
}

/// The three default dashboards. Names match the shipped roles
/// (Basic / Tuning / Racing).
pub fn default_dashboards() -> Vec<DashFile> {
    vec![
        // Basic — one page, glanceable cluster: big RPM dial, AFR
        // readout, MAP bar, coolant/intake bars, battery.
        DashFile {
            schema_version: SCHEMA_VERSION,
            name: "Basic".into(),
            defaults: Some(DashDefaults {
                style: Some(StyleTokens {
                    palette: Some(default_palette("#e2e8f0")),
                    ..Default::default()
                }),
                motion: None,
            }),
            pages: vec![page(
                "main",
                "Main",
                vec![
                    item("RPM", 0.30, 0.06, 0.40, 0.44, Some(Anchor::Top), 0),
                    item("AFR", 0.04, 0.10, 0.20, 0.18, Some(Anchor::TopLeft), 0),
                    item("BAT", 0.04, 0.34, 0.20, 0.16, Some(Anchor::Left), 0),
                    item("MAP", 0.76, 0.10, 0.20, 0.18, Some(Anchor::TopRight), 0),
                    item("CTMP", 0.78, 0.60, 0.18, 0.34, Some(Anchor::BottomRight), 0),
                    item("ATMP", 0.04, 0.60, 0.18, 0.34, Some(Anchor::BottomLeft), 0),
                ],
            )],
            assets: Assets::default(),
        },
        // Tuning — monitoring-heavy: RPM, AFR, MAP, lambda trend, advance.
        DashFile {
            schema_version: SCHEMA_VERSION,
            name: "Tuning".into(),
            defaults: None,
            pages: vec![page(
                "tuning",
                "Tuning",
                vec![
                    item("RPM", 0.02, 0.04, 0.30, 0.34, Some(Anchor::TopLeft), 0),
                    item("MAP", 0.36, 0.04, 0.30, 0.20, Some(Anchor::Top), 0),
                    item("AFR", 0.70, 0.04, 0.28, 0.20, Some(Anchor::TopRight), 0),
                    item("WB", 0.02, 0.44, 0.60, 0.50, Some(Anchor::BottomLeft), 0),
                    item("ADV", 0.66, 0.30, 0.32, 0.24, Some(Anchor::Right), 0),
                    item("CTMP", 0.66, 0.60, 0.32, 0.34, Some(Anchor::BottomRight), 0),
                ],
            )],
            assets: Assets::default(),
        },
        // Racing — one giant tach, minimal else.
        DashFile {
            schema_version: SCHEMA_VERSION,
            name: "Racing".into(),
            defaults: None,
            pages: vec![page(
                "racing",
                "Racing",
                vec![
                    item("RPM", 0.20, 0.02, 0.60, 0.72, Some(Anchor::Center), 0),
                    item("AFR", 0.02, 0.78, 0.30, 0.18, Some(Anchor::BottomLeft), 0),
                    item("MAP", 0.36, 0.78, 0.28, 0.18, Some(Anchor::Bottom), 0),
                    item("BAT", 0.68, 0.78, 0.30, 0.18, Some(Anchor::BottomRight), 0),
                ],
            )],
            assets: Assets::default(),
        },
    ]
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dash::v2::validate::{validate_dash, validate_gauge};

    #[test]
    fn default_gauges_validate_cleanly() {
        for g in default_gauges() {
            let report = validate_gauge(&g);
            assert!(
                report.is_ok(),
                "gauge {} failed validation: {:?}",
                g.id,
                report.errors
            );
        }
    }

    #[test]
    fn default_dashboards_validate_cleanly() {
        for d in default_dashboards() {
            let report = validate_dash(&d);
            assert!(
                report.is_ok(),
                "dashboard {} failed validation: {:?}",
                d.name,
                report.errors
            );
            assert!(!d.pages[0].items.is_empty());
        }
    }

    #[test]
    fn dashboard_refs_resolve_to_default_gauges() {
        let gauges = default_gauges();
        let ids: Vec<&str> = gauges.iter().map(|g| g.id.as_str()).collect();
        for d in default_dashboards() {
            for page in &d.pages {
                for item in &page.items {
                    assert!(
                        ids.contains(&item.gauge_ref.as_str()),
                        "dashboard {} references unknown gauge {}",
                        d.name,
                        item.gauge_ref
                    );
                }
            }
        }
    }

    #[test]
    fn default_ulids_are_valid_and_deterministic() {
        assert_eq!(default_ulid("RPM"), "01J8DASHRPM000000000000000");
        for tag in ["RPM", "MAP", "AFR", "CTMP", "ATMP", "BAT", "WB", "ADV"] {
            let id = default_ulid(tag);
            assert_eq!(id.len(), 26);
            assert!(super::super::validate::is_valid_ulid(&id), "{id}");
        }
        // Gauges are unique by id.
        let gauges = default_gauges();
        let mut ids: Vec<&str> = gauges.iter().map(|g| g.id.as_str()).collect();
        ids.sort_unstable();
        ids.dedup();
        assert_eq!(ids.len(), gauges.len());
    }

    #[test]
    fn defaults_roundtrip_through_json() {
        for g in default_gauges() {
            let json = super::super::io::gauge_to_json(&g).unwrap();
            let back = super::super::io::parse_gauge(&json).unwrap();
            assert_eq!(back, g);
        }
        for d in default_dashboards() {
            let json = super::super::io::dash_to_json(&d).unwrap();
            let back = super::super::io::parse_dash(&json).unwrap();
            assert_eq!(back, d);
        }
    }
}
