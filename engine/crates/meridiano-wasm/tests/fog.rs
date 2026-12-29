use meridiano_wasm::*;

const TILE: usize = 8192;

/// O espaço de trabalho, como a página o vê.
fn room(len: usize) -> &'static mut [u8] {
    let at = meridiano_fog_buffer(len as u32);
    assert!(!at.is_null());
    // SAFETY: o espaço acabou de ser garantido com este tamanho, e o teste usa uma thread só.
    unsafe { std::slice::from_raw_parts_mut(at, len) }
}
fn shape(points: &[(f64, f64)], radius: f64, width: u32, height: u32, top: u32) -> Option<Vec<u8>> {
    let bytes = (width as usize).div_ceil(256) * TILE;
    let len = bytes + points.len() * VERTEX;
    let input = room(len);
    for (raw, (x, y)) in input[bytes..].chunks_exact_mut(VERTEX).zip(points) {
        raw[..8].copy_from_slice(&x.to_le_bytes());
        raw[8..].copy_from_slice(&y.to_le_bytes());
    }
    (meridiano_fog_shape(points.len() as u32, radius, width, height, top) == 1).then(|| room(len)[..bytes].to_vec())
}
fn count(bits: &[u8]) -> u32 {
    bits.iter().map(|b| b.count_ones()).sum()
}

#[test]
fn descobre_soma_tira_e_mostra() {
    // Recorte de 3 × 2: a segunda linha começa no ponto 256, e não no 3.
    let input = room(TILE + 6);
    input.fill(255);
    input[TILE..].copy_from_slice(&[1, 0, 2, 0, 0, 1]);
    assert_eq!(meridiano_fog_discover(3, 2), 1);
    let found = room(TILE).to_vec();
    assert_eq!((found[0], found[32], count(&found)), (0b101, 0b100, 3));

    let both = room(TILE * 2);
    both.fill(0);
    both[TILE..].copy_from_slice(&found);
    assert_eq!([0, 0, 1, 1].map(|remove| meridiano_fog_merge(remove)), [2, 1, 2, 1]);
    assert_eq!(count(&room(TILE)[..TILE]), 0);

    room(TILE)[..TILE].copy_from_slice(&found);
    assert!(room(TILE + 24).len() > TILE);
    room(TILE + 24)[..TILE].copy_from_slice(&found);
    assert_eq!(meridiano_fog_alpha(3, 2), 1);
    let alphas: Vec<u8> = room(TILE + 24)[TILE..].iter().skip(3).step_by(4).copied().collect();
    assert_eq!(alphas, [255, 0, 255, 0, 0, 255]);
}

#[test]
fn escurece_so_o_que_e_lembrado() {
    room(16).copy_from_slice(&[255, 255, 255, 255, 200, 100, 50, 255, 0, 0, 0, 128, 0, 0, 0, 127]);
    assert_eq!(meridiano_fog_darken(2), 1);
    assert_eq!(room(16)[..8], [93, 97, 107, 255, 0, 0, 0, 0]);
}

#[test]
fn formas_por_faixa() {
    let square = [(255.0, 1.0), (255.0, 2.0), (257.0, 2.0), (257.0, 1.0)];
    let tiles = shape(&square, 0.0, 257, 300, 0).unwrap();
    assert_eq!((count(&tiles[..TILE]), count(&tiles[TILE..])), (1, 1));
    assert_eq!(count(&shape(&square, 0.0, 257, 300, 256).unwrap()), 0);
    assert!(count(&shape(&[(10.0, 250.0)], 20.0, 257, 300, 256).unwrap()) > 0);
}

#[test]
fn recusa_entrada_invalida_e_continua_respondendo() {
    let one = [(1.0, 1.0)];
    assert!(shape(&one, 3.0, 16, 16, 0).is_some());
    for (radius, width, height, top) in
        [(-1.0, 16, 16, 0), (f64::NAN, 16, 16, 0), (257.0, 16, 16, 0), (3.0, 16, 8193, 0), (3.0, 16, 16, 256), (3.0, 16, 16, 1)]
    {
        assert!(shape(&one, radius, width, height, top).is_none(), "{radius} {width} {height} {top}");
    }
    for bad in [f64::NAN, f64::INFINITY, 1e9] {
        assert!(shape(&[(bad, 1.0)], 3.0, 16, 16, 0).is_none());
    }
    assert!(shape(&[(1.0, 1.0); 129], 0.0, 16, 16, 0).is_none());
    assert_eq!(meridiano_fog_shape(0, 3.0, 16, 16, 0), 0);
    assert_eq!(meridiano_fog_shape(1, 3.0, 0, 16, 0), 0);
    assert_eq!(meridiano_fog_shape(u32::MAX, 3.0, u32::MAX, u32::MAX, 0), 0);
    for (width, height) in [(0, 1), (1, 0), (257, 1), (1, 257), (u32::MAX, u32::MAX)] {
        assert_eq!((meridiano_fog_discover(width, height), meridiano_fog_alpha(width, height)), (0, 0));
    }
    assert_eq!(meridiano_fog_darken(65_537), 0);
    assert_eq!(meridiano_fog_darken(u32::MAX), 0);
    assert!(meridiano_fog_buffer((1 << 19) + 1).is_null());
    assert!(shape(&one, 3.0, 16, 16, 0).is_some());
}

#[test]
fn sem_espaco_garantido_nao_ha_resposta() {
    room(TILE * 2);
    meridiano_fog_clear();
    assert_eq!((meridiano_fog_merge(0), meridiano_fog_discover(1, 1), meridiano_fog_darken(1)), (0, 0, 0));
}
