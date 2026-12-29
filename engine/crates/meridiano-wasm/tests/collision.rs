use meridiano_wasm::*;

/// Escreve a entrada como a página escreve.
fn write(values: &[f64]) {
    let to = meridiano_collision_buffer(values.len() as u32);
    assert!(!to.is_null());
    // SAFETY: o buffer acabou de ser garantido com este tamanho, e o teste usa uma thread só.
    unsafe { std::slice::from_raw_parts_mut(to, values.len()) }.copy_from_slice(values);
}
const WALL: [f64; 4] = [105.0, -70.0, 105.0, 140.0];
const TOKEN: [f64; 7] = [35.0, 35.0, 1.0, 1.0, 1.0, 0.0, 1.0];

fn load(walls: &[f64]) -> i32 {
    write(walls);
    meridiano_collision_load((walls.len() / 4) as u32)
}
fn prefix(token: [f64; 7], path: &[f64]) -> i32 {
    write(&[&token[..], path].concat());
    meridiano_collision_prefix(1, (path.len() / 2) as u32, 70.0, 0.0, 0.0)
}

#[test]
fn carrega_consulta_troca_e_solta() {
    let path = [20.0, 0.0, 140.0, 0.0];
    assert_eq!(prefix(TOKEN, &path), -1, "sem paredes carregadas não há resposta");
    assert_eq!(load(&WALL), 1);
    assert_eq!(prefix(TOKEN, &path), 1);
    assert_eq!(prefix(TOKEN, &path), 1, "o índice serve para várias consultas");
    assert_eq!(meridiano_collision_crosses(0.0, 0.0, 200.0, 0.0), 1);
    assert_eq!(meridiano_collision_crosses(0.0, 0.0, 100.0, 0.0), 0);
    // A porta abriu: nada da geometria anterior sobra.
    assert_eq!(load(&[]), 1);
    assert_eq!(prefix(TOKEN, &path), 2);
    assert_eq!(meridiano_collision_crosses(0.0, 0.0, 200.0, 0.0), 0);
    meridiano_collision_clear();
    assert_eq!(prefix(TOKEN, &path), -1);
}

#[test]
fn recusa_entrada_invalida_e_volta_a_funcionar() {
    assert_eq!(load(&WALL), 1);
    for bad in [f64::NAN, f64::INFINITY, 1e13] {
        assert_eq!(prefix(TOKEN, &[bad, 0.0]), -1);
        assert_eq!(meridiano_collision_crosses(bad, 0.0, 1.0, 1.0), -1);
    }
    let flat = [35.0, 35.0, 0.0, 1.0, 1.0, 0.0, 1.0];
    assert_eq!(prefix(flat, &[1.0, 0.0]), -1);
    write(&[&TOKEN[..], &[140.0, 0.0]].concat());
    for cell in [0.0, -70.0, f64::NAN] {
        assert_eq!(meridiano_collision_prefix(1, 1, cell, 0.0, 0.0), -1);
    }
    for (bodies, steps) in [(1, 60_000), (u32::MAX, 1), (1, u32::MAX)] {
        assert_eq!(meridiano_collision_prefix(bodies, steps, 70.0, 0.0, 0.0), -1);
    }
    assert!(meridiano_collision_buffer(u32::MAX).is_null());
    assert_eq!(prefix(TOKEN, &[140.0, 0.0]), 0);
    // Geometria recusada não deixa a anterior valendo.
    assert_eq!(load(&[f64::NAN, 0.0, 1.0, 1.0]), 0);
    assert_eq!(prefix(TOKEN, &[140.0, 0.0]), -1);
    assert_eq!(meridiano_collision_load(u32::MAX), 0);
    assert_eq!(load(&WALL), 1);
    assert_eq!(prefix(TOKEN, &[140.0, 0.0]), 0);
}

#[test]
fn cada_instancia_tem_as_proprias_paredes() {
    assert_eq!(load(&WALL), 1);
    std::thread::spawn(|| assert_eq!(meridiano_collision_crosses(0.0, 0.0, 200.0, 0.0), -1)).join().unwrap();
    assert_eq!(meridiano_collision_crosses(0.0, 0.0, 200.0, 0.0), 1);
}

#[test]
fn convive_com_a_grade_e_a_regua() {
    assert_eq!(meridiano_grid_set(0.0, 0.0, 70.0, 1.0, 0.0), 1);
    assert_eq!(meridiano_measure_set(0.0, 0.0, 70.0, 1.0, 0.0, 1, 1.5, 0), 1);
    assert_eq!(meridiano_trail_push(0.0, 0.0), 1);
    assert_eq!(load(&WALL), 1);
    assert_eq!(prefix(TOKEN, &[140.0, 0.0]), 0);
    assert_eq!(meridiano_trail_reach(140.0, 0.0), 1);
    assert_eq!(meridiano_grid_cell(71.0, 1.0), 1);
    assert_eq!(prefix(TOKEN, &[20.0, 0.0]), 1);
}
