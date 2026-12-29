use meridiano_core::{Applied, Glide, Grid, Mover, Origin, Point, Rotation, Space};

fn mover(key: u32, group: u32, x: f64, y: f64) -> Mover {
    Mover { key, group, position: Point::new(x, y), width: 1.0, height: 1.0 }
}
fn origin(key: u32, x: f64, y: f64) -> Origin {
    Origin { key, position: Point::new(x, y), width: 1.0, height: 1.0 }
}
fn scene() -> Space {
    let mut space = Space::new();
    let movers = [mover(1, 7, 0.0, 0.0), mover(2, 7, 10.0, 5.0), mover(3, 0, 50.0, 50.0), mover(4, 9, 80.0, 0.0), mover(5, 9, 90.0, 0.0)];
    assert_eq!(space.apply((1.0, 1.0), true, &movers, &[]), Applied::Done);
    space
}
fn grab(space: &mut Space, keys: &[(u32, f64, f64)]) -> Vec<u32> {
    let leaders: Vec<_> = keys.iter().map(|&(key, x, y)| origin(key, x, y)).collect();
    assert!(space.grab(&leaders, &[]));
    space.held().iter().map(|m| m.key).collect()
}

#[test]
fn o_grupo_segue_o_condutor_com_a_mesma_distancia() {
    let mut space = scene();
    assert_eq!(grab(&mut space, &[(1, 0.0, 0.0)]), [1, 2]);
    for step in 0..1000 {
        let _ = space.carry(Point::new(f64::from(step) * 0.1, 0.1)).count();
    }
    // Depois de mil movimentos, a conta ainda é origem mais deslocamento.
    assert_eq!(space.carry(Point::new(3.0, -1.0)).collect::<Vec<_>>(), [Point::new(3.0, -1.0), Point::new(13.0, 4.0)]);
    assert_eq!(grab(&mut space, &[(4, 80.0, 0.0), (2, 10.0, 5.0), (3, 50.0, 50.0)]), [4, 2, 3, 1, 5]);
}

#[test]
fn lote_altera_insere_e_remove_so_o_que_traz() {
    let mut space = scene();
    assert_eq!(space.apply((2.0, 1.0), false, &[mover(2, 0, 11.0, 5.0), mover(6, 7, 1.0, 1.0)], &[3]), Applied::Done);
    assert_eq!(space.len(), 5);
    assert!(space.held().is_empty(), "o gesto recomeça sobre a cena nova");
    assert_eq!(grab(&mut space, &[(1, 0.0, 0.0)]), [1, 6]);
    assert!(!space.grab(&[origin(3, 0.0, 0.0)], &[]));
    assert_eq!(space.apply((3.0, 1.0), true, &[mover(1, 7, 0.0, 0.0)], &[]), Applied::Done);
    assert_eq!(grab(&mut space, &[(1, 0.0, 0.0)]), [1], "nada da cena anterior sobra");
}

#[test]
fn lote_repetido_antigo_ou_invalido_nao_muda_nada() {
    let mut space = scene();
    assert_eq!(space.apply((3.0, 1.0), false, &[mover(1, 7, 5.0, 5.0)], &[]), Applied::Done);
    for sequence in [3.0, 2.0] {
        assert_eq!(space.apply((sequence, 1.0), false, &[mover(1, 0, 99.0, 99.0)], &[]), Applied::Stale);
    }
    let broken: [(&[Mover], &[u32]); 7] = [
        (&[mover(1, 0, 9.0, 9.0), mover(2, 0, f64::NAN, 0.0)], &[]),
        (&[mover(1, 0, 9.0, 9.0), mover(0, 0, 0.0, 0.0)], &[]),
        (&[mover(1, 0, 9.0, 9.0), mover(1, 0, 8.0, 8.0)], &[]),
        (&[mover(1, 0, 9.0, 9.0)], &[1]),
        (&[mover(1, 0, 9.0, 9.0)], &[42]),
        (&[mover(1, 0, 9.0, 9.0)], &[3, 3]),
        (&[Mover { width: 0.0, ..mover(1, 0, 9.0, 9.0) }], &[]),
    ];
    for (upserts, removed) in broken {
        assert_eq!(space.apply((4.0, 1.0), false, upserts, removed), Applied::Invalid);
    }
    assert_eq!(space.apply((f64::NAN, 1.0), false, &[], &[]), Applied::Invalid);
    assert_eq!(space.len(), 5);
    assert_eq!(grab(&mut space, &[(2, 10.0, 5.0)]), [2, 1]);
    assert_eq!(space.carry(Point::new(0.0, 0.0)).last(), Some(Point::new(5.0, 5.0)));
    assert_eq!(space.apply((4.0, 1.0), false, &[], &[1]), Applied::Done, "o lote recusado não gastou a sequência");
}

#[test]
fn encaixe_usa_o_tamanho_do_condutor() {
    let grid = Grid::new(Point::new(0.0, 0.0), 70.0, Rotation::NONE).unwrap();
    let mut space = Space::new();
    assert_eq!(space.land(&grid, Point::new(1.0, 1.0)), None);
    let big = Mover { width: 2.0, height: 3.0, ..mover(1, 0, 0.0, 0.0) };
    space.apply((1.0, 1.0), true, &[big], &[]);
    assert!(space.grab(&[Origin { width: 2.0, height: 3.0, ..origin(1, 0.0, 0.0) }], &[]));
    assert_eq!(space.land(&grid, Point::new(80.0, 80.0)), Some(Point::new(70.0, 105.0)));
}

#[test]
fn arrastes_alheios_andam_no_mesmo_instante() {
    let mut space = Space::new();
    let glide = |x: f64| Glide { from: Point::new(x, 0.0), to: Point::new(x + 10.0, 20.0) };
    assert!(space.follow(2, 1000.0, vec![glide(0.0), glide(100.0)]));
    assert!(space.follow(1, 1010.0, vec![glide(50.0)]));
    let xs = |space: &Space, now: f64| space.sample(now, 20.0).map(|p| p.x).collect::<Vec<_>>();
    assert_eq!(xs(&space, 1010.0), [50.0, 5.0, 105.0]);
    assert_eq!(xs(&space, 900.0), [50.0, 0.0, 100.0], "relógio que volta não sai da origem");
    assert_eq!(xs(&space, 5000.0), [60.0, 10.0, 110.0]);
    assert!(!space.follow(1, 0.0, vec![Glide { from: Point::new(f64::NAN, 0.0), to: Point::new(0.0, 0.0) }]));
    space.unfollow(2);
    assert_eq!(xs(&space, 1010.0), [50.0]);
    space.clear();
    assert_eq!(xs(&space, 1010.0), [] as [f64; 0]);
}

#[test]
fn a_revisao_ordena_os_lotes_e_a_mesma_revisao_aceita_outra_perspectiva() {
    let mut space = scene();
    assert_eq!(space.apply((5.0, 1.0), false, &[mover(1, 7, 1.0, 0.0)], &[]), Applied::Done);
    assert_eq!(space.apply((5.0, 2.0), false, &[], &[3]), Applied::Done);
    for old in [(5.0, 2.0), (5.0, 1.0), (4.0, 9.0)] {
        assert_eq!(space.apply(old, true, &[], &[]), Applied::Stale);
    }
    assert_eq!(space.len(), 4);
}

#[test]
fn posicao_pendente_so_vale_no_gesto() {
    let mut space = scene();
    let xs = |space: &Space| space.carry(Point::new(1.0, 0.0)).map(|p| p.x).collect::<Vec<_>>();
    assert!(space.grab(&[origin(1, 100.0, 0.0)], &[origin(2, 110.0, 5.0), origin(3, 999.0, 0.0)]));
    assert_eq!(xs(&space), [101.0, 111.0]);
    assert!(!space.grab(&[origin(1, 0.0, 0.0)], &[origin(2, f64::NAN, 0.0)]));
    assert!(space.held().is_empty());
    assert!(space.grab(&[origin(1, 0.0, 0.0)], &[]));
    assert_eq!(xs(&space), [1.0, 11.0], "a cena confirmada não mudou");
}
