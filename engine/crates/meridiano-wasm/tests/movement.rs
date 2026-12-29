use meridiano_wasm::*;

/// Escreve a entrada e reserva espaço para a resposta, como a página faz.
fn write(values: &[f64]) {
    let to = meridiano_movement_buffer(values.len().max(16) as u32);
    assert!(!to.is_null());
    // SAFETY: o buffer acabou de ser garantido com este tamanho, e cada teste roda na própria thread.
    unsafe { std::slice::from_raw_parts_mut(to, values.len()) }.copy_from_slice(values);
}
fn read(count: i32) -> Vec<f64> {
    assert!(count >= 0);
    // SAFETY: `write` garantiu 16 números, e nenhum teste lê mais que isso.
    unsafe { std::slice::from_raw_parts(meridiano_movement_buffer(16), count as usize) }.to_vec()
}
const PAIR: [f64; 12] = [1.0, 7.0, 0.0, 0.0, 1.0, 1.0, 2.0, 7.0, 10.0, 0.0, 1.0, 1.0];

#[test]
fn carrega_pega_desloca_e_encaixa() {
    write(&PAIR);
    assert_eq!(meridiano_movement_apply(1.0, 1.0, 1, 2, 0), 1);
    assert_eq!(meridiano_movement_apply(1.0, 1.0, 1, 2, 0), 0, "lote repetido");
    write(&[2.0, 10.0, 0.0, 1.0, 1.0]);
    let held = meridiano_movement_grab(1, 0);
    assert_eq!(read(held), [2.0, 1.0]);
    assert_eq!(meridiano_movement_carry(5.0, -5.0), 2);
    assert_eq!(read(4), [15.0, -5.0, 5.0, -5.0]);
    // O acompanhante ainda não confirmado parte de onde aparece.
    write(&[2.0, 10.0, 0.0, 1.0, 1.0, 1.0, 40.0, 0.0, 1.0, 1.0]);
    assert_eq!(meridiano_movement_grab(1, 1), 2);
    assert_eq!(meridiano_movement_carry(5.0, -5.0), 2);
    assert_eq!(read(4), [15.0, -5.0, 45.0, -5.0]);
    assert_eq!(meridiano_movement_land(0.0, 0.0, 70.0, 1.0, 0.0, 80.0, 1.0), 1);
    assert_eq!(read(2), [105.0, 35.0]);
    // Só o que mudou: o acompanhante saiu da visão.
    write(&[1.0]);
    assert_eq!(meridiano_movement_apply(2.0, 1.0, 0, 0, 1), 1);
    write(&[2.0, 10.0, 0.0, 1.0, 1.0]);
    assert_eq!(meridiano_movement_grab(1, 0), 1);
    meridiano_movement_clear();
    assert_eq!(meridiano_movement_grab(1, 0), -1);
}

#[test]
fn acompanha_e_solta_arrastes_alheios() {
    write(&[0.0, 0.0, 10.0, 0.0, 100.0, 0.0, 110.0, 0.0]);
    assert_eq!(meridiano_movement_follow(1, 1000.0, 2), 1);
    assert_eq!(meridiano_movement_sample(1010.0, 20.0), 2);
    assert_eq!(read(4), [5.0, 0.0, 105.0, 0.0]);
    assert_eq!(meridiano_movement_sample(1010.0, 0.0), -1);
    assert_eq!(meridiano_movement_sample(f64::NAN, 20.0), -1);
    meridiano_movement_unfollow(1);
    assert_eq!(meridiano_movement_sample(1010.0, 20.0), 0);
}

#[test]
fn recusa_entrada_invalida_sem_perder_a_cena() {
    write(&PAIR);
    assert_eq!(meridiano_movement_apply(1.0, 1.0, 1, 2, 0), 1);
    for bad in [-1.0, 1.5, f64::NAN, f64::INFINITY] {
        write(&[bad, 0.0, 0.0, 0.0, 1.0, 1.0]);
        assert_eq!(meridiano_movement_apply(2.0, 1.0, 0, 1, 0), -1);
        write(&[bad, 0.0, 0.0, 1.0, 1.0]);
        assert_eq!(meridiano_movement_grab(1, 0), -1);
    }
    assert_eq!(meridiano_movement_apply(2.0, 1.0, 0, u32::MAX, u32::MAX), -1);
    assert_eq!(meridiano_movement_grab(u32::MAX, 0), -1);
    assert_eq!(meridiano_movement_grab(1, u32::MAX), -1);
    assert_eq!(meridiano_movement_follow(1, 0.0, u32::MAX), -1);
    assert!(meridiano_movement_buffer(u32::MAX).is_null());
    write(&[1.0, 0.0, 0.0, 1.0, 1.0]);
    assert_eq!(meridiano_movement_grab(1, 0), 2);
    assert_eq!(meridiano_movement_carry(f64::NAN, 0.0), -1);
    assert_eq!(meridiano_movement_land(0.0, 0.0, 0.0, 1.0, 0.0, 1.0, 1.0), -1);
    assert_eq!(meridiano_movement_carry(1.0, 0.0), 2);
}
