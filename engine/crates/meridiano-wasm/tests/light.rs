use meridiano_wasm::*;

/// Escreve a entrada como a página escreve.
fn write(values: &[f64]) {
    let to = meridiano_light_buffer(values.len() as u32);
    assert!(!to.is_null());
    // SAFETY: o buffer acabou de ser garantido com este tamanho, e o teste usa uma thread só.
    unsafe { std::slice::from_raw_parts_mut(to, values.len()) }.copy_from_slice(values);
}
const WALL: [f64; 4] = [40.0, 0.0, 40.0, 100.0];
const TORCH: [f64; LAMP] = [20.5, 50.5, 40.0, 20.0, 1.0, 1.0, 1.0, 1.0, 1.0, 0.0, -1.0, 1.0];

fn walls(values: &[f64]) -> i32 {
    write(values);
    meridiano_light_walls((values.len() / LIGHT_SEGMENT) as u32)
}
fn lamps(values: &[f64]) -> i32 {
    write(values);
    meridiano_light_lamps((values.len() / LAMP) as u32)
}
fn dark() -> i32 {
    meridiano_light_tone(0.0, 0.42, 0.42, 1.0, 1.0, 1.0)
}
fn pixels(x: f64, y: f64, width: u32, height: u32, step: u32) -> Option<Vec<u8>> {
    let from = meridiano_light_master(x, y, width, height, step);
    let len = (width.div_ceil(step) * height.div_ceil(step) * 4) as usize;
    // SAFETY: o recorte acabou de ser escrito com este tamanho.
    (!from.is_null()).then(|| unsafe { std::slice::from_raw_parts(from, len) }.to_vec())
}
fn one(x: f64) -> Option<u8> {
    pixels(x, 50.0, 1, 1, 1).map(|p| p[0])
}

#[test]
fn configura_calcula_troca_e_solta() {
    assert_eq!(one(20.0), None, "sem paredes e ambiente não há resposta");
    assert_eq!(meridiano_light_lamps(0), 0, "fontes sem paredes carregadas");
    assert_eq!((walls(&WALL), lamps(&TORCH), dark()), (1, 1, 1));
    assert_eq!((one(20.0), one(50.0)), (Some(255), Some(107)));
    assert_eq!((meridiano_light_reached(0), meridiano_light_reached(1), meridiano_light_reached(9)), (1, 1, 0));
    // A porta abriu: as fontes da geometria anterior saem junto com ela.
    assert_eq!(walls(&[]), 1);
    assert_eq!(one(20.0), Some(107));
    assert_eq!(lamps(&TORCH), 1);
    assert!(one(50.0) > Some(107));
    // A fonte igual é aproveitada, e a que se moveu, refeita.
    assert_eq!(lamps(&[&TORCH[..], &[120.5], &TORCH[1..]].concat()), 1);
    assert_eq!((one(20.0), one(120.0), one(80.0)), (Some(255), Some(255), one(161.0)));
    meridiano_light_clear();
    assert_eq!(one(20.0), None);
}

#[test]
fn a_entrada_continua_valida_depois_de_soltar() {
    let before = meridiano_light_buffer(64);
    meridiano_light_clear();
    assert_eq!(meridiano_light_buffer(64), before);
    assert_eq!((walls(&WALL), lamps(&TORCH), dark()), (1, 1, 1));
    assert_eq!(one(50.0), Some(107));
}

#[test]
fn trocar_as_paredes_mantem_os_buffers_de_saida() {
    assert_eq!((walls(&WALL), lamps(&TORCH), dark()), (1, 1, 1));
    let both = || (meridiano_light_master(0.0, 0.0, 256, 256, 1), meridiano_light_channels(0.0, 0.0, 256, 256, 1));
    let before = both();
    for shut in [&[][..], &WALL[..]] {
        assert_eq!((walls(shut), lamps(&TORCH)), (1, 1));
        assert_eq!(both(), before);
    }
}

#[test]
fn o_recorte_pequeno_depois_do_grande_nao_traz_restos() {
    assert_eq!((walls(&WALL), lamps(&TORCH), dark()), (1, 1, 1));
    let small = pixels(16.0, 46.0, 9, 7, 1).unwrap();
    let large = pixels(0.0, 0.0, 256, 256, 1).unwrap();
    assert!(large.chunks_exact(4).all(|p| p[3] == 255));
    assert_eq!(pixels(16.0, 46.0, 9, 7, 1).unwrap(), small);
    for y in 0..7 {
        let from = ((46 + y) * 256 + 16) * 4;
        assert_eq!(small[y * 36..(y + 1) * 36], large[from..from + 36]);
    }
}

#[test]
fn a_mistura_comum_sai_sem_ambiente_nem_piso() {
    assert_eq!((walls(&WALL), lamps(&TORCH)), (1, 1));
    let read = |x: f64| {
        let from = meridiano_light_channels(x, 50.0, 1, 1, 1);
        assert!(!from.is_null());
        // SAFETY: um ponto tem cinco números.
        unsafe { std::slice::from_raw_parts(from, 5) }.to_vec()
    };
    assert_eq!(read(20.0), [1.0; 5]);
    assert_eq!(read(50.0), [0.0; 5]);
}

#[test]
fn recusa_entrada_invalida_e_volta_a_funcionar() {
    assert_eq!((walls(&WALL), lamps(&TORCH), dark()), (1, 1, 1));
    for (width, height, step) in [(0, 1, 1), (1, 0, 1), (1, 1, 0), (1 << 17, 1, 1), (2048, 2048, 1), (1 << 16, 1 << 16, 1), (u32::MAX, u32::MAX, 1)] {
        assert!(meridiano_light_master(0.0, 0.0, width, height, step).is_null(), "{width} × {height} a cada {step}");
        assert!(meridiano_light_channels(0.0, 0.0, width, height, step).is_null());
    }
    assert_eq!(one(f64::NAN), None);
    assert!(meridiano_light_buffer(u32::MAX).is_null());
    assert_eq!(meridiano_light_lamps(u32::MAX), 0);
    assert_eq!(one(20.0), Some(107), "fontes recusadas não deixam as anteriores valendo");
    for (field, bad) in [(0, f64::NAN), (2, -1.0), (4, f64::INFINITY)] {
        let mut broken = TORCH;
        broken[field] = bad;
        assert_eq!(lamps(&broken), 0);
    }
    assert_eq!(meridiano_light_tone(0.0, 0.0, 0.42, 1.0, 1.0, 1.0), 0);
    assert_eq!(one(20.0), None);
    assert_eq!(walls(&[f64::NAN, 0.0, 1.0, 1.0]), 0);
    assert_eq!((walls(&WALL), lamps(&TORCH), dark()), (1, 1, 1));
    assert_eq!(one(20.0), Some(255));
}

#[test]
fn convive_com_a_colisao_e_a_grade() {
    assert_eq!(meridiano_grid_set(0.0, 0.0, 70.0, 1.0, 0.0), 1);
    assert_eq!((walls(&WALL), lamps(&TORCH), dark()), (1, 1, 1));
    assert_eq!(meridiano_collision_load(0), 1);
    assert_eq!(one(50.0), Some(107));
    meridiano_light_clear();
    assert_eq!(meridiano_collision_crosses(0.0, 0.0, 200.0, 0.0), 0);
    assert_eq!(meridiano_grid_cell(71.0, 1.0), 1);
}
