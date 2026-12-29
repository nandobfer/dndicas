use meridiano_wasm::*;

/// Escreve a entrada como a página escreve.
fn write(values: &[f64]) {
    let to = meridiano_sight_buffer(values.len() as u32);
    assert!(!to.is_null());
    // SAFETY: o buffer acabou de ser garantido com este tamanho, e o teste usa uma thread só.
    unsafe { std::slice::from_raw_parts_mut(to, values.len()) }.copy_from_slice(values);
}
const WALL: [f64; 4] = [40.0, 0.0, 40.0, 100.0];
/// Vê até 40 e, no escuro, até 10.
const EYE: [f64; LAMP] = [20.5, 50.5, 40.0, 10.0, 0.0, 0.0, 0.0, 0.0, 1.0, 0.0, -1.0, 1.0];
const TORCH: [f64; LAMP] = [20.5, 50.5, 40.0, 20.0, 1.0, 1.0, 1.0, 1.0, 1.0, 0.0, -1.0, 1.0];

fn walls(values: &[f64]) -> i32 {
    write(values);
    meridiano_sight_walls((values.len() / LIGHT_SEGMENT) as u32)
}
fn place(values: &[f64], eyes: u32) -> i32 {
    write(values);
    meridiano_sight_place((values.len() / LAMP) as u32, eyes)
}
/// O ponto e a maior luz que chega nele.
fn one(x: f64) -> Option<(u8, f32)> {
    let from = meridiano_sight_area(x, 50.0, 1, 1, 1);
    // SAFETY: o recorte de um ponto acabou de ser escrito.
    (!from.is_null()).then(|| unsafe { (*meridiano_sight_mask(), *from.add(4)) })
}

#[test]
fn configura_calcula_troca_e_solta() {
    assert_eq!(one(20.0), None, "sem paredes não há resposta");
    assert_eq!(meridiano_sight_place(0, 1), 0, "observadores sem paredes carregadas");
    assert_eq!((walls(&WALL), place(&EYE, 1)), (1, 1));
    assert_eq!((one(20.0), one(35.0), one(45.0)), (Some((2, 0.0)), Some((1, 0.0)), Some((0, 0.0))));
    // Trocar as luzes não mexe nos observadores, e o que está oculto continua sem luz.
    assert_eq!(place(&TORCH, 0), 1);
    assert_eq!((one(20.0), one(45.0)), (Some((2, 1.0)), Some((0, 0.0))));
    assert!(one(35.0).unwrap().1 > 0.0);
    assert_eq!((meridiano_sight_reached(0), meridiano_sight_reached(1), meridiano_sight_reached(9)), (2, 2, 0));
    // A porta abriu: observadores e luzes da geometria anterior saem junto com ela.
    assert_eq!(walls(&[]), 1);
    assert_eq!(one(20.0), Some((0, 0.0)));
    assert_eq!(place(&EYE, 1), 1);
    assert_eq!(one(45.0), Some((1, 0.0)));
    meridiano_sight_clear();
    assert_eq!(one(20.0), None);
}

#[test]
fn a_visao_e_a_luz_do_mestre_nao_dividem_geometria() {
    assert_eq!((walls(&WALL), place(&EYE, 1)), (1, 1));
    assert_eq!(meridiano_light_walls(0), 1);
    meridiano_light_clear();
    assert_eq!((one(35.0), one(45.0)), (Some((1, 0.0)), Some((0, 0.0))));
}

#[test]
fn recusa_entrada_e_recorte_invalidos() {
    assert_eq!((walls(&WALL), place(&EYE, 1)), (1, 1));
    for (at, value) in [(0, f64::NAN), (2, -1.0), (3, f64::INFINITY)] {
        let mut eye = EYE;
        eye[at] = value;
        assert_eq!(place(&eye, 1), 0, "{at}");
        assert_eq!(one(20.0), Some((0, 0.0)), "recusado, não sobra observador");
    }
    for (width, height, step) in [(0, 1, 1), (1, 0, 1), (1, 1, 0), (65_536, 65_536, 1)] {
        assert!(meridiano_sight_area(0.0, 0.0, width, height, step).is_null());
    }
    assert_eq!(walls(&[f64::NAN, 0.0, 1.0, 1.0]), 0);
    assert_eq!(one(20.0), None);
}
