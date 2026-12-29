//! Os mesmos vetores conferidos em TypeScript e no binário WASM (`tests/fixtures/vtt-engine/fog.json`), com igualdade exata.

use meridiano_core::fog::{alpha, darken, discover, merge, Band, SIDE, TILE};
use meridiano_core::Point;
use serde_json::Value;

fn data() -> Value {
    serde_json::from_str(include_str!("../../../../tests/fixtures/vtt-engine/fog.json")).unwrap()
}
fn list(v: &Value) -> &Vec<Value> {
    v.as_array().unwrap()
}
fn size(v: &Value) -> usize {
    v.as_u64().unwrap() as usize
}
fn bytes(v: &Value) -> Vec<u8> {
    list(v).iter().map(|n| size(n) as u8).collect()
}
/// `[valor, quantos, valor, quantos…]`.
fn runs(v: &Value) -> Vec<u8> {
    list(v).chunks_exact(2).flat_map(|run| vec![size(&run[0]) as u8; size(&run[1])]).collect()
}

#[test]
fn descobre_como_o_typescript() {
    // O mesmo fragmento para todos: nada de um caso sobra no seguinte.
    let mut tile = vec![0; TILE];
    for case in list(&data()["discover"]) {
        discover(&runs(&case["seen"]), size(&case["width"]), &mut tile);
        assert!(tile == runs(&case["tile"]), "{}", case["name"]);
    }
}

#[test]
fn pinta_as_formas_como_o_typescript() {
    for case in list(&data()["shape"]) {
        let points: Vec<Point> =
            list(&case["points"]).iter().map(|p| Point::new(p[0].as_f64().unwrap(), p[1].as_f64().unwrap())).collect();
        let (width, height, radius) = (size(&case["width"]), size(&case["height"]), case["radius"].as_f64().unwrap());
        let mut found = Vec::new();
        for top in (0..height).step_by(SIDE) {
            let mut tiles = vec![0; width.div_ceil(SIDE) * TILE];
            let mut band = Band { tiles: &mut tiles, width, top, rows: (height - top).min(SIDE) };
            if radius == 0.0 {
                band.polygon(&points);
            } else {
                band.brush(&points, radius);
            }
            for (column, tile) in tiles.chunks_exact(TILE).enumerate().filter(|(_, tile)| tile.iter().any(|b| *b != 0)) {
                found.push((format!("{}:{top}", column * SIDE), tile.to_vec()));
            }
        }
        found.sort();
        let expected: Vec<(String, Vec<u8>)> =
            list(&case["tiles"]).iter().map(|t| (t[0].as_str().unwrap().to_owned(), runs(&t[1]))).collect();
        assert!(found == expected, "{}", case["name"]);
    }
}

#[test]
fn soma_tira_mostra_e_escurece_como_o_typescript() {
    let data = data();
    for case in list(&data["merge"]) {
        let mut tile = runs(&case["tile"]);
        let changed = merge(&mut tile, &runs(&case["delta"]), case["remove"].as_bool().unwrap());
        assert_eq!(changed, case["changed"].as_bool().unwrap(), "{}", case["name"]);
        assert!(tile == runs(&case["out"]), "{}", case["name"]);
    }
    for case in list(&data["alpha"]) {
        let (width, height) = (size(&case["width"]), size(&case["height"]));
        let mut out = vec![7; width * height * 4];
        alpha(&runs(&case["tile"]), width, &mut out);
        let expected: Vec<u8> = runs(&case["out"]).into_iter().flat_map(|a| [0, 0, 0, a]).collect();
        assert!(out == expected, "{width} × {height}");
    }
    let mut pixels = bytes(&data["darken"]["pixels"]);
    darken(&mut pixels, &bytes(&data["darken"]["mask"]));
    assert!(pixels == bytes(&data["darken"]["out"]));
}
