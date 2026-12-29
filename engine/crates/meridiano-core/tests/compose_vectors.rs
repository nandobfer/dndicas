//! Os mesmos vetores conferidos em TypeScript e no binário WASM (`tests/fixtures/vtt-engine/compose.json`), com igualdade exata.

use meridiano_core::compose::{Plan, Rect, View, MAX_DIRTY};
use serde_json::Value;

fn view(v: &Value) -> View {
    let n = |key: &str| v[key].as_f64().unwrap();
    View { width: n("width"), height: n("height"), x: n("x"), y: n("y"), zoom: n("zoom"), density: n("density") }
}
fn rects(v: &Value) -> Vec<Rect> {
    v.as_array().unwrap().iter().map(|r| std::array::from_fn(|i| r[i].as_f64().unwrap())).collect()
}
const VIEW: View = View { width: 400.0, height: 300.0, x: 0.0, y: 0.0, zoom: 1.0, density: 1.0 };

#[test]
fn planeja_como_o_typescript() {
    let data: Value = serde_json::from_str(include_str!("../../../../tests/fixtures/vtt-engine/compose.json")).unwrap();
    for case in data.as_array().unwrap() {
        let before = (!case["before"].is_null()).then(|| view(&case["before"]));
        let plan = Plan::new(before.as_ref(), &view(&case["now"]), &rects(&case["dirty"])).unwrap();
        let expected = &case["plan"];
        assert_eq!(plan.full, expected["full"].as_bool().unwrap(), "{}", case["name"]);
        assert_eq!([plan.dx, plan.dy], [expected["dx"].as_f64().unwrap(), expected["dy"].as_f64().unwrap()], "{}", case["name"]);
        assert_eq!(plan.rects(), rects(&expected["rects"]), "{}", case["name"]);
    }
}

#[test]
fn recusa_entrada_invalida() {
    for bad in [f64::NAN, f64::INFINITY, 0.0, -1.0, 0.5, 40_000.0] {
        assert!(Plan::new(None, &View { width: bad, ..VIEW }, &[]).is_none(), "{bad}");
        assert!(Plan::new(Some(&View { height: bad, ..VIEW }), &VIEW, &[]).is_none(), "{bad}");
    }
    for bad in [f64::NAN, f64::INFINITY, 0.0, -1.0] {
        assert!(Plan::new(None, &View { zoom: bad, ..VIEW }, &[]).is_none(), "{bad}");
        assert!(Plan::new(None, &View { density: bad, ..VIEW }, &[]).is_none(), "{bad}");
    }
    assert!(Plan::new(None, &View { x: f64::NAN, ..VIEW }, &[]).is_none());
    assert!(Plan::new(Some(&VIEW), &VIEW, &[[0.0, f64::NAN, 1.0, 1.0]]).is_none());
    assert!(Plan::new(Some(&VIEW), &VIEW, &[[0.0, 0.0, -1.0, 1.0]]).is_none());
    assert!(Plan::new(Some(&VIEW), &VIEW, &[[0.0; 4]; MAX_DIRTY + 1]).is_none());
}
