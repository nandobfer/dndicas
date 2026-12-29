//! Os mesmos vetores conferidos em TypeScript e no binário WASM (`tests/fixtures/vtt-engine/collision.json`). As decisões não têm folga.

use meridiano_core::{rests, sweep, valid_prefix, Body, Bounds, Point, Rotation, Segment, SpatialIndex};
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
fn segment(v: &Value) -> Segment {
    Segment::new(pair(v), Point::new(num(&v[2]), num(&v[3])))
}
fn data() -> Value {
    serde_json::from_str(include_str!("../../../../tests/fixtures/vtt-engine/collision.json")).unwrap()
}

#[test]
fn passagem_repouso_e_prefixo() {
    let data = data();
    for case in list(&data["passages"]) {
        let (name, cell, start) = (case["name"].as_str().unwrap(), num(&case["cell"]), pair(&case["start"]));
        let walls = SpatialIndex::new(list(&case["walls"]).iter().map(segment).collect());
        let path: Vec<_> = list(&case["path"]).iter().map(pair).collect();
        let bodies: Vec<_> = list(&case["tokens"])
            .iter()
            .map(|t| Body {
                position: Point::new(num(&t["position"]["x"]), num(&t["position"]["y"])),
                width: num(&t["size"]["width"]),
                height: num(&t["size"]["height"]),
                unturn: Rotation { cos: num(&t["cos"]), sin: num(&t["sin"]) },
                circle: t["circle"].as_bool().unwrap(),
            })
            .collect();
        let passed = valid_prefix(bodies.iter().copied(), path.iter().copied(), start, cell, &walls);
        assert_eq!(passed as u64, case["passed"].as_u64().unwrap(), "{name}");
        for (body, rest) in bodies.iter().zip(list(&case["rests"])) {
            assert_eq!(rests(body, cell, &walls), rest.as_bool().unwrap(), "{name}: repouso");
        }
        let mut last = start;
        for (i, (&next, hits)) in path.iter().zip(list(&case["hits"])).enumerate() {
            for (body, hit) in bodies.iter().zip(list(hits)) {
                let found = sweep(body, body.position.plus(last), body.position.plus(next), cell, &walls);
                assert_eq!(u64::from(found), hit.as_u64().unwrap(), "{name}: trecho {i}");
            }
            last = next;
        }
    }
}

#[test]
fn travessia_e_projecao() {
    let data = data();
    for case in list(&data["crossings"]) {
        let (name, wall, line) = (case["name"].as_str().unwrap(), segment(&case["wall"]), segment(&case["line"]));
        assert_eq!(wall.meets(line.a, line.b), case["crosses"].as_bool().unwrap(), "{name}");
        let (own, p) = (wall.project(line.a), &case["projection"]);
        for (a, b) in [(own.t, &p["t"]), (own.point.x, &p["x"]), (own.point.y, &p["y"]), (own.distance, &p["distance"])] {
            assert!((a - num(b)).abs() <= 1e-9 * num(b).abs().max(1.0), "{name}: {a} != {b}");
        }
    }
}

#[test]
fn travessia_com_o_indice_dividido() {
    let data = data();
    for case in list(&data["indexed"]) {
        let walls = SpatialIndex::new(list(&case["walls"]).iter().map(segment).collect());
        for (line, expected) in list(&case["lines"]).iter().map(segment).zip(list(&case["crosses"])) {
            let found = walls.any(&Bounds::around(line.a, line.b, 0.0), |s| s.meets(line.a, line.b));
            assert_eq!(found, expected.as_bool().unwrap(), "{}: {line:?}", case["name"]);
        }
    }
}

#[test]
fn recorte_das_portas_por_tipo_de_parede() {
    let data = data();
    for case in list(&data["cuts"]) {
        let name = case["name"].as_str().unwrap();
        let mut left = Vec::new();
        segment(&case["wall"]).cut(list(&case["openings"]).iter().map(|o| (num(&o[0]), num(&o[1]))), |s| left.push(s));
        let blocking: Vec<_> = list(&case["blocking"]).iter().map(segment).collect();
        assert_eq!(left.len(), blocking.len(), "{name}");
        for (a, b) in left.iter().zip(&blocking) {
            assert!(a.a.minus(b.a).length() < 1e-9 && a.b.minus(b.b).length() < 1e-9, "{name}: {a:?} != {b:?}");
        }
    }
}
