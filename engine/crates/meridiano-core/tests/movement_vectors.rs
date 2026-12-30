//! Os mesmos vetores conferidos em TypeScript e no binário WASM (`tests/fixtures/vtt-engine/movement.json`), sem folga.

use meridiano_core::{Glide, Grid, Mover, Origin, Point, Rotation, Space};
use serde_json::Value;

fn num(v: &Value) -> f64 {
    v.as_f64().unwrap()
}
fn list(v: &Value) -> &Vec<Value> {
    v.as_array().unwrap()
}
fn pair(v: &Value) -> Point {
    Point::new(num(&v[0]), num(&v[1]))
}
fn data() -> Value {
    serde_json::from_str(include_str!("../../../../tests/fixtures/vtt-engine/movement.json")).unwrap()
}
fn origin(m: &Mover) -> Origin {
    Origin { key: m.key, position: m.position, width: m.width, height: m.height }
}
fn key(v: &Value) -> u32 {
    v.as_u64().unwrap() as u32
}

#[test]
fn grupos_deslocados() {
    let data = data();
    let movers: Vec<_> = list(&data["scene"])
        .iter()
        .map(|m| Mover {
            key: key(&m[0]),
            group: key(&m[1]),
            position: Point::new(num(&m[2]), num(&m[3])),
            width: num(&m[4]),
            height: num(&m[5]),
        })
        .collect();
    let mut space = Space::new();
    space.apply((1.0, 1.0), true, &movers, &[]);
    for case in list(&data["carries"]) {
        let leaders: Vec<_> = list(&case["leaders"]).iter().map(key).collect();
        let origins: Vec<_> = leaders.iter().map(|k| origin(movers.iter().find(|m| m.key == *k).unwrap())).collect();
        assert!(space.grab(&origins, &[]));
        let found: Vec<_> = space.held().iter().map(|m| m.key).zip(space.carry(pair(&case["delta"]))).collect();
        let expected: Vec<_> = list(&case["held"]).iter().map(|h| (key(&h[0]), Point::new(num(&h[1]), num(&h[2])))).collect();
        assert_eq!(found, expected, "{leaders:?}");
    }
}

#[test]
fn encaixe() {
    for case in list(&data()["lands"]) {
        let grid = &case["grid"];
        let turn = Rotation { cos: num(&case["cos"]), sin: num(&case["sin"]) };
        let grid = Grid::new(Point::new(num(&grid["x"]), num(&grid["y"])), num(&grid["size"]), turn).unwrap();
        let mover = Mover { key: 1, group: 0, position: Point::new(0.0, 0.0), width: num(&case["size"][0]), height: num(&case["size"][1]) };
        let mut space = Space::new();
        space.apply((1.0, 1.0), true, &[mover], &[]);
        space.grab(&[origin(&mover)], &[]);
        assert_eq!(space.land(&grid, pair(&case["point"])), Some(pair(&case["end"])), "{case}");
    }
}

#[test]
fn interpolacao() {
    let data = data();
    let glides = list(&data["glides"]).iter().map(|g| Glide { from: pair(g), to: Point::new(num(&g[2]), num(&g[3])) }).collect();
    let mut space = Space::new();
    assert!(space.follow(1, 0.0, glides));
    for case in list(&data["samples"]) {
        let found: Vec<_> = space.sample(num(&case["elapsed"]), num(&case["span"])).collect();
        assert_eq!(found, list(&case["points"]).iter().map(pair).collect::<Vec<_>>(), "{} ms", case["elapsed"]);
    }
}
