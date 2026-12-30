//! Os mesmos vetores conferidos em TypeScript e no binário WASM (`tests/fixtures/vtt-engine/light.json`), com igualdade exata.

use meridiano_core::light::{Area, Field, Lamp, Painter, Tone, CHANNELS};
use meridiano_core::{Point, Rotation, Segment, SpatialIndex};
use serde_json::Value;

fn num(v: &Value) -> f64 {
    v.as_f64().unwrap()
}
fn list(v: &Value) -> &Vec<Value> {
    v.as_array().unwrap()
}
fn color(v: &Value) -> [f64; 3] {
    [0, 1, 2].map(|i| num(&v[i]))
}

#[test]
fn a_luz_e_identica_a_do_typescript() {
    let data: Value = serde_json::from_str(include_str!("../../../../tests/fixtures/vtt-engine/light.json")).unwrap();
    // O mesmo espaço de trabalho para todos: nada de um recorte sobra no seguinte.
    let mut painter = Painter::default();
    for case in list(&data) {
        let name = case["name"].as_str().unwrap();
        let point = |a: &Value, b: &Value| Point::new(num(a), num(b));
        let walls = SpatialIndex::new(list(&case["walls"]).iter().map(|w| Segment::new(point(&w[0], &w[1]), point(&w[2], &w[3]))).collect());
        let fields: Vec<_> = list(&case["lamps"])
            .iter()
            .map(|l| Lamp {
                origin: point(&l["origin"]["x"], &l["origin"]["y"]),
                radius: num(&l["radius"]),
                bright: num(&l["bright"]),
                power: num(&l["power"]),
                color: color(&l["color"]),
                facing: Rotation { cos: num(&l["cos"]), sin: num(&l["sin"]) },
                cone: (num(&l["angle"]) < 360.0).then(|| num(&l["limit"])),
            })
            .map(|lamp| Field::new(lamp, &walls))
            .collect();
        let tone = &case["tone"];
        let tone = Tone { base: num(&tone["base"]), level: num(&tone["level"]), floor: num(&tone["floor"]), color: color(&tone["color"]) };
        let side = |i: usize| case["rect"][i].as_u64().unwrap() as u32;
        let area = |step: &Value| Area { x: num(&case["rect"][0]), y: num(&case["rect"][1]), width: side(2), height: side(3), step: step.as_u64().unwrap() as u32 };

        let full = area(&case["step"]);
        let mut pixels = vec![0; full.columns() * full.rows() * 4];
        painter.master(&fields, &tone, &full, &mut pixels);
        let rows = list(&case["rows"]);
        assert_eq!(rows.len(), full.rows(), "{name}");
        for (y, (line, expected)) in pixels.chunks_exact(full.columns() * 4).zip(rows).enumerate() {
            let found: String = line.chunks_exact(4).flat_map(|p| &p[..3]).map(|n| format!("{n:02x}")).collect();
            assert_eq!(found, expected.as_str().unwrap(), "{name}: linha {y}");
            assert!(line.chunks_exact(4).all(|p| p[3] == 255), "{name}");
        }

        let coarse = area(&case["mix"]["step"]);
        let mut mix = vec![0.0; coarse.columns() * coarse.rows() * CHANNELS];
        painter.channels(&fields, &coarse, None, &mut mix);
        let expected: Vec<_> = list(&case["mix"]["values"]).iter().map(|v| num(v) as f32).collect();
        assert_eq!(mix, expected, "{name}: mistura");
    }
}
