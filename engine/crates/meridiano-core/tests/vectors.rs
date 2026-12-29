//! Os mesmos vetores conferidos em TypeScript e no binário WASM (`tests/fixtures/vtt-engine/geometry.json`).

use meridiano_core::{Diagonal, Grid, Point, Rotation, Scale, Snap, Trail};
use serde_json::Value;

fn num(v: &Value) -> f64 {
    v.as_f64().unwrap()
}
fn point(v: &Value) -> Point {
    Point::new(num(&v["x"]), num(&v["y"]))
}
/// A folga acompanha a grandeza das coordenadas. As escolhas discretas (célula, aresta, cruzamento) não têm folga: errar uma sai dela.
fn near(a: f64, b: f64, size: f64, what: &str) {
    assert!((a - b).abs() <= 1e-9 * size.max(1.0), "{what}: {a} != {b}");
}
fn near_point(a: Point, b: Point, size: f64, what: &str) {
    near(a.x, b.x, size, what);
    near(a.y, b.y, size, what);
}

#[test]
fn repete_a_referencia_typescript() {
    let data: Value = serde_json::from_str(include_str!("../../../../tests/fixtures/vtt-engine/geometry.json")).unwrap();
    let zooms: Vec<f64> = data["zooms"].as_array().unwrap().iter().map(num).collect();
    let mut checked = 0;
    for case in data["cases"].as_array().unwrap() {
        let (name, g) = (case["name"].as_str().unwrap(), &case["grid"]);
        let size = num(&g["size"]);
        // A mesma rotação que o navegador passa ao WASM: só assim um empate entre arestas cai para o mesmo lado.
        let rotation = Rotation { cos: num(&case["cos"]), sin: num(&case["sin"]) };
        let native = Rotation::from_degrees(num(&g["rotation"]));
        near(native.cos, rotation.cos, 1.0, name);
        near(native.sin, rotation.sin, 1.0, name);
        let grid = Grid::new(point(g), size, rotation).unwrap();
        let diagonal = match g["diagonal"].as_str().unwrap() {
            "simple" => Diagonal::Simple,
            "alternating" => Diagonal::Alternating,
            _ => Diagonal::Euclidean,
        };
        let scale = Scale::new(grid, g["enabled"].as_bool().unwrap(), num(&g["distance"]), diagonal).unwrap();
        let reach = |p: Point| p.x.abs().max(p.y.abs()).max(size);
        for p in case["points"].as_array().unwrap() {
            let (world, what) = (point(&p["world"]), format!("{name} {}", p["spot"]));
            near_point(grid.to_world(point(&p["spot"])), world, reach(world), &what);
            near_point(grid.to_grid(world), point(&p["grid"]), reach(world) / size, &what);
            assert_eq!(grid.cell(world), point(&p["cell"]), "{what}");
            if p["center"].is_null() {
                continue;
            }
            near_point(grid.snap(world, Snap::Center, 1.0), point(&p["center"]), reach(world), &what);
            for (zoom, edge) in zooms.iter().zip(p["edges"].as_array().unwrap()) {
                near_point(grid.snap(world, Snap::Edges, *zoom), point(edge), reach(world), &format!("{what} zoom {zoom}"));
            }
            checked += 1;
        }
        for path in case["paths"].as_array().unwrap() {
            let what = format!("{name}, {}", path["name"]);
            let mut trail = Trail::new();
            let reaches: Vec<_> = path["points"].as_array().unwrap().iter().map(|p| trail.push(&scale, point(p)).unwrap()).collect();
            let total = num(&path["total"]);
            for (reach, segment) in reaches[1..].iter().zip(path["segments"].as_array().unwrap()) {
                near(reach.segment, num(segment), total, &what);
            }
            near(reaches.last().unwrap().total, total, total, &what);
            checked += 1;
        }
    }
    assert!(checked > 200, "{checked}");
}
