//! Regiões e níveis, contra os vetores compartilhados com TypeScript e WASM (`tests/fixtures/vtt-engine/map.json`).

use meridiano_core::map::{Plan, View, MAX_REGIONS};
use serde_json::Value;

fn view(width: f64, height: f64, camera: (f64, f64, f64), size: (f64, f64), density: f64) -> View {
    View { width, height, x: camera.0, y: camera.1, zoom: camera.2, view_width: size.0, view_height: size.1, density }
}

#[test]
fn repete_a_referencia_typescript() {
    let data: Value = serde_json::from_str(include_str!("../../../../tests/fixtures/vtt-engine/map.json")).unwrap();
    let mut plan = Plan::new();
    for case in data.as_array().unwrap() {
        let name = case["name"].as_str().unwrap();
        let n = |key: &str| case["view"][key].as_f64().unwrap();
        let v = view(n("width"), n("height"), (n("x"), n("y"), n("zoom")), (n("viewWidth"), n("viewHeight")), n("density"));
        assert!(plan.update(&v, case["previous"].as_u64().map(|n| n as u32)), "{name}");
        assert_eq!(u64::from(plan.level), case["level"].as_u64().unwrap(), "{name}");
        assert_eq!(plan.visible as u64, case["visible"].as_u64().unwrap(), "{name}");
        let expected: Vec<Vec<f64>> = case["regions"].as_array().unwrap().iter().map(|r| r.as_array().unwrap().iter().map(|n| n.as_f64().unwrap()).collect()).collect();
        let found: Vec<Vec<f64>> = plan.regions().iter().map(|r| vec![r.col, r.row, r.x, r.y, r.width, r.height]).collect();
        assert_eq!(found, expected, "{name}");
    }
}

#[test]
fn as_regioes_visiveis_cobrem_a_tela_sem_fresta_nem_sobreposicao() {
    let mut plan = Plan::new();
    for zoom in [0.02, 0.11, 0.25, 0.4, 0.77, 1.0, 3.0] {
        for (x, y) in [(0.0, 0.0), (-333.3, 41.7), (250.0, -120.0)] {
            let v = view(4097.0, 3001.0, (x, y, zoom), (1280.0, 720.0), 1.0);
            assert!(plan.update(&v, None));
            if plan.visible == 0 {
                assert!(4097.0 * zoom + x <= 0.0 || 3001.0 * zoom + y <= 0.0);
                continue;
            }
            let area: f64 = plan.regions()[..plan.visible].iter().map(|r| r.width * r.height).sum();
            let edge = |pick: fn(&meridiano_core::map::Region) -> (f64, f64)| {
                plan.regions()[..plan.visible].iter().map(pick).fold((f64::MAX, f64::MIN), |a, b| (a.0.min(b.0), a.1.max(b.1)))
            };
            let (left, right) = edge(|r| (r.x, r.x + r.width));
            let (top, bottom) = edge(|r| (r.y, r.y + r.height));
            assert_eq!(area, (right - left) * (bottom - top));
            assert!(left <= (-x / zoom).max(0.0) && right >= ((1280.0 - x) / zoom).min(4097.0));
            assert!(top <= (-y / zoom).max(0.0) && bottom >= ((720.0 - y) / zoom).min(3001.0));
            // O nível nunca fica abaixo do que a tela pede, salvo no mais grosso possível.
            assert!(plan.level == 0 || 0.5_f64.powi(plan.level as i32) >= zoom);
        }
    }
}

#[test]
fn respeita_o_teto_e_recusa_entrada_invalida() {
    let mut plan = Plan::new();
    assert!(plan.update(&view(1e6, 1e6, (0.0, 0.0, 1.0), (1e6, 1e6), 1.0), None));
    assert!(plan.visible > 0 && plan.regions().len() <= MAX_REGIONS);
    let good = view(1000.0, 1000.0, (0.0, 0.0, 0.5), (800.0, 600.0), 1.0);
    for bad in [
        View { width: 0.0, ..good },
        View { height: f64::NAN, ..good },
        View { width: 1e9, ..good },
        View { x: f64::INFINITY, ..good },
        View { zoom: -1.0, ..good },
        View { view_width: 0.0, ..good },
        View { density: f64::INFINITY, ..good },
    ] {
        assert!(!plan.update(&bad, None));
        assert!(plan.regions().is_empty());
    }
    assert!(plan.update(&good, None));
}
