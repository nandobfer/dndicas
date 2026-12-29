//! Os mesmos vetores conferidos em TypeScript e no binário WASM (`tests/fixtures/vtt-engine/sight.json`), com igualdade exata.

use meridiano_core::light::{Area, Field, Lamp, Painter, CHANNELS};
use meridiano_core::sight::{DARK, HIDDEN, SEEN};
use meridiano_core::{Point, Rotation, Segment, SpatialIndex};
use serde_json::Value;

fn num(v: &Value) -> f64 {
    v.as_f64().unwrap()
}
fn list(v: &Value) -> &Vec<Value> {
    v.as_array().unwrap()
}
fn point(a: &Value, b: &Value) -> Point {
    Point::new(num(a), num(b))
}
/// Fonte ou observador: neste, o alcance no escuro ocupa a luz plena.
fn field(v: &Value, walls: &SpatialIndex) -> Field {
    let eye = v.get("dark");
    let lamp = Lamp {
        origin: point(&v["origin"]["x"], &v["origin"]["y"]),
        radius: num(&v["radius"]),
        bright: num(eye.unwrap_or(&v["bright"])),
        power: if eye.is_some() { 0.0 } else { num(&v["power"]) },
        color: if eye.is_some() { [0.0; 3] } else { [0, 1, 2].map(|i| num(&v["color"][i])) },
        facing: Rotation { cos: num(&v["cos"]), sin: num(&v["sin"]) },
        cone: (num(&v["angle"]) < 360.0).then(|| num(&v["limit"])),
    };
    Field::new(lamp, walls)
}

#[test]
fn a_visao_e_identica_a_do_typescript() {
    let data: Value = serde_json::from_str(include_str!("../../../../tests/fixtures/vtt-engine/sight.json")).unwrap();
    // O mesmo espaço de trabalho para todos: nada de uma perspectiva sobra na seguinte.
    let mut painter = Painter::default();
    for case in list(&data) {
        let name = case["name"].as_str().unwrap();
        let walls =
            SpatialIndex::new(list(&case["walls"]).iter().map(|w| Segment::new(point(&w[0], &w[1]), point(&w[2], &w[3]))).collect());
        let fields = |key: &str| list(&case[key]).iter().map(|v| field(v, &walls)).collect::<Vec<_>>();
        let side = |i: usize| case["rect"][i].as_u64().unwrap() as u32;
        let area = Area {
            x: num(&case["rect"][0]),
            y: num(&case["rect"][1]),
            width: side(2),
            height: side(3),
            step: case["step"].as_u64().unwrap() as u32,
        };

        let points = area.columns() * area.rows();
        let mut seen = vec![9; points];
        painter.sight(&fields("watchers"), &area, &mut seen);
        let rows: Vec<String> = seen.chunks_exact(area.columns()).map(|line| line.iter().map(|n| n.to_string()).collect()).collect();
        assert_eq!(rows, list(&case["rows"]).iter().map(|v| v.as_str().unwrap()).collect::<Vec<_>>(), "{name}");

        let mut mix = vec![9.0; points * CHANNELS];
        painter.channels(&fields("lamps"), &area, Some(&seen), &mut mix);
        let found: Vec<f32> = mix.chunks_exact(CHANNELS).step_by(7).flatten().copied().collect();
        assert_eq!(found, list(&case["mix"]).iter().map(|v| num(v) as f32).collect::<Vec<_>>(), "{name}: mistura");
    }
}

#[test]
fn a_ordem_dos_observadores_nao_importa() {
    let walls = SpatialIndex::new(Vec::new());
    let eye = |x: f64, dark: f64| {
        Field::new(
            Lamp {
                origin: Point::new(x, 0.5),
                radius: 4.0,
                bright: dark,
                power: 0.0,
                color: [0.0; 3],
                facing: Rotation { cos: 1.0, sin: 0.0 },
                cone: None,
            },
            &walls,
        )
    };
    let area = Area { x: 0.0, y: 0.0, width: 12, height: 1, step: 1 };
    let mut painter = Painter::default();
    let mut look = |eyes: &[Field]| {
        let mut seen = vec![0; 12];
        painter.sight(eyes, &area, &mut seen);
        seen
    };
    let both = look(&[eye(2.5, 2.0), eye(4.5, 0.0)]);
    assert_eq!(both, look(&[eye(4.5, 0.0), eye(2.5, 2.0)]));
    assert_eq!((both[2], both[6], both[11]), (DARK, SEEN, HIDDEN));
}
