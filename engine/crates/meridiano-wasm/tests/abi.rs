//! O estado é de cada thread, e cada teste roda na sua.

use meridiano_wasm::*;

fn read(at: usize) -> f64 {
    unsafe { *meridiano_buffer().add(at) }
}
fn write(points: &[(f64, f64)]) {
    for (i, (x, y)) in points.iter().enumerate() {
        unsafe {
            *meridiano_buffer().add(i * 2) = *x;
            *meridiano_buffer().add(i * 2 + 1) = *y;
        }
    }
}

#[test]
fn a_interface_configura_responde_e_recusa() {
    assert_eq!(meridiano_abi(), ABI);
    assert_eq!(meridiano_version(), 7 << 8);
    assert_eq!([0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map(|code| meridiano_capability(code)), [1, 1, 1, 1, 1, 1, 1, 1, 1, 0]);

    // Sem configuração não há resposta.
    assert_eq!(meridiano_grid_snap(0.0, 0.0, 0, 1.0), 0);
    assert_eq!(meridiano_trail_push(0.0, 0.0), 0);

    assert_eq!(meridiano_grid_set(0.0, 0.0, 70.0, 1.0, 0.0), 1);
    assert_eq!(meridiano_grid_snap(80.0, -10.0, 0, 1.0), 1);
    assert_eq!((read(0), read(1)), (105.0, -35.0));
    assert_eq!(meridiano_grid_snap(72.0, 1.0, 1, 1.0), 1);
    assert_eq!((read(0), read(1)), (70.0, 0.0));
    assert_eq!(meridiano_grid_cell(-1.0, 71.0), 1);
    assert_eq!((read(0), read(1)), (-1.0, 1.0));
    assert_eq!(meridiano_grid_snap(1.0, 1.0, 7, 1.0), 0);
    assert_eq!(meridiano_grid_snap(1.0, 1.0, 1, 0.0), 0);
    assert_eq!(meridiano_grid_snap(f64::NAN, 1.0, 0, 1.0), 0);

    // A medição não usa a grade do encaixe.
    assert_eq!(meridiano_measure_path(2), 0);
    assert_eq!(meridiano_measure_set(0.0, 0.0, 70.0, 1.0, 0.0, 1, 1.5, 1), 1);
    write(&[(0.0, 0.0), (70.0, 70.0), (140.0, 140.0)]);
    assert_eq!(meridiano_measure_path(3), 1);
    assert_eq!((read(OUT), read(OUT + 1), read(OUT + 2)), (4.5, 1.5, 3.0));
    assert_eq!(meridiano_measure_path(1), 0);
    assert_eq!(meridiano_measure_path(meridiano_max_points() + 1), 0);

    assert_eq!(meridiano_trail_push(0.0, 0.0), 1);
    assert_eq!(meridiano_trail_push(70.0, 70.0), 1);
    assert_eq!(meridiano_trail_reach(140.0, 140.0), 1);
    assert_eq!((read(0), read(1)), (3.0, 4.5));
    // Medir de uma vez não mexe na trajetória em curso.
    write(&[(0.0, 0.0), (0.0, 70.0)]);
    assert_eq!(meridiano_measure_path(2), 1);
    assert_eq!(meridiano_trail_pop(), 1);
    assert_eq!(meridiano_trail_reach(70.0, 70.0), 1);
    assert_eq!((read(0), read(1)), (1.5, 1.5));

    // Escala nova descarta a trajetória; escala inválida desliga só a medição.
    assert_eq!(meridiano_measure_set(0.0, 0.0, 0.0, 1.0, 0.0, 1, 1.5, 1), 0);
    assert_eq!(meridiano_trail_reach(1.0, 1.0), 0);
    assert_eq!(meridiano_grid_snap(1.0, 1.0, 0, 1.0), 1);
}

#[test]
fn cada_thread_tem_o_proprio_estado() {
    let start = std::sync::Barrier::new(4);
    std::thread::scope(|scope| {
        for n in 1..=4 {
            let start = &start;
            scope.spawn(move || {
                let size = f64::from(n) * 10.0;
                assert_eq!(meridiano_grid_snap(0.0, 0.0, 0, 1.0), 0, "configuração de outra thread");
                start.wait();
                for _ in 0..2000 {
                    assert_eq!(meridiano_grid_set(0.0, 0.0, size, 1.0, 0.0), 1);
                    assert_eq!(meridiano_grid_snap(1.0, 1.0, 0, 1.0), 1);
                    assert_eq!((read(0), read(1)), (size / 2.0, size / 2.0));
                }
            });
        }
    });
}

#[test]
fn o_mapa_nao_mexe_na_grade_nem_na_trajetoria() {
    assert_eq!(meridiano_grid_set(0.0, 0.0, 70.0, 1.0, 0.0), 1);
    assert_eq!(meridiano_measure_set(0.0, 0.0, 70.0, 1.0, 0.0, 1, 1.5, 0), 1);
    assert_eq!(meridiano_trail_push(0.0, 0.0), 1);

    assert_eq!(meridiano_map_plan(1500.0, 700.0, 0.0, 0.0, 0.5, 400.0, 400.0, 1.0, -1), 1);
    assert_eq!((read(0), read(1), read(2)), (1.0, 1.0, 2.0));
    let region = |i: usize| std::array::from_fn::<f64, MAP_FIELDS, _>(|n| read(MAP_HEAD + i * MAP_FIELDS + n));
    assert_eq!(region(0), [0.0, 0.0, 0.0, 0.0, 1024.0, 700.0]);
    assert_eq!(region(1), [1.0, 0.0, 1024.0, 0.0, 476.0, 700.0]);

    // O maior plano cabe no buffer, e o que não serve é recusado.
    assert_eq!(meridiano_map_plan(8192.0, 8192.0, 0.0, 0.0, 1.0, 8192.0, 8192.0, 1.0, -1), 1);
    assert_eq!((read(0), read(1), read(2)), (0.0, 256.0, 256.0));
    assert_eq!(meridiano_map_plan(0.0, 700.0, 0.0, 0.0, 0.5, 400.0, 400.0, 1.0, -1), 0);
    assert_eq!(meridiano_map_plan(1500.0, 700.0, f64::NAN, 0.0, 0.5, 400.0, 400.0, 1.0, -1), 0);

    assert_eq!(meridiano_trail_reach(70.0, 0.0), 1);
    assert_eq!((read(0), read(1)), (1.5, 1.5));
    assert_eq!(meridiano_grid_cell(71.0, 0.0), 1);
    assert_eq!((read(0), read(1)), (1.0, 0.0));
}
