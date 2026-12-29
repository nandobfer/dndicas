use meridiano_core::{group_passes, rests, sweep, valid_prefix, Body, Point, Rotation, Segment, SpatialIndex};

const CELL: f64 = 70.0;

fn walls() -> SpatialIndex {
    SpatialIndex::new(vec![Segment::new(Point::new(105.0, -70.0), Point::new(105.0, 140.0))])
}
fn token(x: f64, circle: bool) -> Body {
    Body { position: Point::new(x, 35.0), width: 1.0, height: 1.0, unturn: Rotation::from_degrees(0.0), circle }
}
fn to(x: f64, y: f64) -> Point {
    Point::new(x, y)
}

#[test]
fn o_percurso_inteiro_conta_e_nao_so_o_destino() {
    for circle in [true, false] {
        let t = token(35.0, circle);
        assert!(sweep(&t, t.position, to(100_000.0, 35.0), CELL, &walls()));
        assert!(!sweep(&t, t.position, to(35.0, 100_000.0), CELL, &walls()));
        // Encostar passa; entrar, não.
        assert!(!sweep(&t, t.position, to(70.0, 35.0), CELL, &walls()));
        assert!(sweep(&t, t.position, to(70.1, 35.0), CELL, &walls()));
    }
}

#[test]
fn quem_esta_sobre_a_parede_so_se_afasta() {
    for circle in [true, false] {
        let t = token(100.0, circle);
        assert!(rests(&t, CELL, &walls()));
        assert!(!rests(&token(70.0, circle), CELL, &walls()));
        assert!(!sweep(&t, t.position, to(60.0, 35.0), CELL, &walls()));
        assert!(sweep(&t, t.position, to(150.0, 35.0), CELL, &walls()));
        assert!(!sweep(&t, t.position, t.position, CELL, &walls()));
    }
}

#[test]
fn o_prefixo_para_no_primeiro_barrado_de_qualquer_um_do_grupo() {
    let free = Body { position: to(35.0, 900.0), ..token(0.0, true) };
    let path = [to(20.0, 0.0), to(30.0, 0.0), to(140.0, 0.0), to(0.0, 0.0)];
    let count = |bodies: &[Body]| valid_prefix(bodies.iter().copied(), path.iter().copied(), to(0.0, 0.0), CELL, &walls());
    assert_eq!(count(&[free]), 4);
    assert_eq!(count(&[free, token(35.0, true)]), 2);
    assert!(group_passes(&[free], &path, CELL, &walls()));
    assert!(!group_passes(&[free, token(35.0, true)], &path, CELL, &walls()));
    assert_eq!(count(&[]), 4);
}
