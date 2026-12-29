use meridiano_wasm::*;

fn write(at: usize, values: &[f64]) {
    for (i, value) in values.iter().enumerate() {
        // SAFETY: o teste escreve dentro do buffer, na thread dona dele.
        unsafe { *meridiano_buffer().add(at + i) = *value };
    }
}
fn read<const N: usize>(at: usize) -> [f64; N] {
    // SAFETY: como em `write`.
    std::array::from_fn(|i| unsafe { *meridiano_buffer().add(at + i) })
}
const VIEW: [f64; COMPOSE_VIEW] = [400.0, 300.0, 0.0, 0.0, 1.0, 2.0];

#[test]
fn le_as_vistas_e_escreve_o_plano() {
    write(0, &[400.0, 300.0, 5.0, 0.0, 1.0, 2.0]);
    write(COMPOSE_VIEW, &VIEW);
    write(COMPOSE_DIRTY, &[8.5, 10.0, 4.0, 2.0]);
    assert_eq!(meridiano_compose_plan(1), 1);
    assert_eq!(read(0), [0.0, 10.0, 0.0, 2.0]);
    assert_eq!(read(COMPOSE_HEAD), [0.0, 0.0, 10.0, 300.0, 10.0, 10.0, 3.0, 2.0]);

    // Sem quadro anterior, vale o Canvas inteiro.
    write(0, &VIEW);
    write(COMPOSE_VIEW, &[0.0]);
    assert_eq!(meridiano_compose_plan(0), 1);
    assert_eq!(read(0), [1.0, 0.0, 0.0, 1.0, 0.0, 0.0, 400.0, 300.0]);
}

#[test]
fn recusa_e_continua_respondendo() {
    write(0, &VIEW);
    write(COMPOSE_VIEW, &VIEW);
    assert_eq!((meridiano_compose_plan(129), meridiano_compose_plan(u32::MAX)), (0, 0));
    write(4, &[f64::NAN]);
    assert_eq!(meridiano_compose_plan(0), 0);
    write(4, &[1.0]);
    assert_eq!(meridiano_compose_plan(0), 1);
    assert_eq!(read(0), [0.0, 0.0, 0.0, 0.0]);
}
