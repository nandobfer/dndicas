//! O planejamento nativo responde igual ao TypeScript e ao WASM, pelos mesmos vetores.

use dndicas_desktop::{
    contracts::Refusal,
    native_engine::{plan, MapView},
};
use serde_json::Value;

fn cases() -> Vec<Value> {
    serde_json::from_str(include_str!("../../../tests/fixtures/vtt-engine/map.json")).unwrap()
}

#[test]
fn repete_os_vetores_compartilhados() {
    for case in cases() {
        let view: MapView = serde_json::from_value(case["view"].clone()).unwrap();
        let previous = case["previous"].as_u64().map(|level| level as u32);
        let plan = plan(view, previous).unwrap();
        assert_eq!(
            (plan.level as u64, plan.visible as u64),
            (case["level"].as_u64().unwrap(), case["visible"].as_u64().unwrap()),
            "{}",
            case["name"]
        );
        let expected: Vec<[f64; 6]> = serde_json::from_value(case["regions"].clone()).unwrap();
        assert_eq!(plan.regions, expected, "{}", case["name"]);
        assert!(plan.compute_us >= 0.0);
    }
}

#[test]
fn recusa_entrada_sem_sentido() {
    let view = cases()[0]["view"].clone();
    for (field, value) in [("width", 0.0), ("zoom", -1.0), ("density", 0.0), ("height", 1e9)] {
        let mut view = view.clone();
        view[field] = value.into();
        assert_eq!(plan(serde_json::from_value(view).unwrap(), None), Err(Refusal::Invalid), "{field}");
    }
    let mut extra = view;
    extra["path"] = "x".into();
    assert!(serde_json::from_value::<MapView>(extra).is_err());
}
