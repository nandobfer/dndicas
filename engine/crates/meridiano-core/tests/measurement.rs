use meridiano_core::{Diagonal, Grid, Point, Rotation, Scale, Trail, MAX_POINTS};

fn scale(diagonal: Diagonal, enabled: bool) -> Scale {
    let grid = Grid::new(Point::new(18.0, -10.0), 70.0, Rotation::from_degrees(37.0)).unwrap();
    Scale::new(grid, enabled, 1.5, diagonal).unwrap()
}
fn at(scale: &Scale, x: f64, y: f64) -> Point {
    scale.grid.to_world(Point::new(x, y))
}
fn near(a: f64, b: f64) {
    assert!((a - b).abs() < 1e-9, "{a} != {b}");
}
fn walk(scale: &Scale, stops: &[(f64, f64)]) -> f64 {
    let mut trail = Trail::new();
    stops.iter().map(|&(x, y)| trail.push(scale, at(scale, x, y)).unwrap().total).last().unwrap()
}

#[test]
fn cada_regra_de_diagonal_soma_o_que_promete() {
    let steps = [(0.0, 0.0), (1.0, 1.0), (2.0, 2.0), (3.0, 3.0), (4.0, 4.0)];
    near(walk(&scale(Diagonal::Simple, true), &steps), 4.0 * 1.5);
    near(walk(&scale(Diagonal::Alternating, true), &steps), 6.0 * 1.5);
    near(walk(&scale(Diagonal::Euclidean, true), &steps), 4.0 * 2f64.sqrt() * 1.5);
    near(walk(&scale(Diagonal::Alternating, false), &steps), 4.0 * 2f64.sqrt() * 1.5);
}

#[test]
fn mover_a_ponta_nao_muda_o_que_ja_foi_fixado() {
    let s = scale(Diagonal::Alternating, true);
    let mut trail = Trail::new();
    trail.push(&s, at(&s, 0.0, 0.0));
    trail.push(&s, at(&s, 1.0, 1.0));
    // A segunda diagonal da trajetória vale 2, mesmo sendo a primeira do trecho.
    let first = trail.reach(&s, at(&s, 2.0, 2.0)).unwrap();
    near(first.segment, 2.0 * 1.5);
    near(first.total, 3.0 * 1.5);
    trail.reach(&s, at(&s, 9.0, -4.0));
    assert_eq!(trail.reach(&s, at(&s, 2.0, 2.0)).unwrap(), first);
    assert_eq!(trail.len(), 2);
}

#[test]
fn tirar_um_vertice_restaura_o_acumulado() {
    let s = scale(Diagonal::Alternating, true);
    let mut trail = Trail::new();
    for n in 0..3 {
        trail.push(&s, at(&s, f64::from(n), f64::from(n)));
    }
    let tip = at(&s, 5.0, 7.0);
    let before = trail.reach(&s, tip).unwrap();
    trail.push(&s, at(&s, 3.0, 3.0));
    assert!(trail.pop());
    assert_eq!(trail.reach(&s, tip).unwrap(), before);
    trail.clear();
    assert!(trail.is_empty() && !trail.pop());
    assert!(trail.reach(&s, tip).is_none());
}

#[test]
fn recusa_ponto_invalido_e_trajetoria_cheia() {
    let s = scale(Diagonal::Simple, true);
    let mut trail = Trail::new();
    assert!(trail.push(&s, Point::new(f64::NAN, 0.0)).is_none());
    for n in 0..MAX_POINTS {
        assert!(trail.push(&s, at(&s, n as f64, 0.0)).is_some());
    }
    assert!(trail.push(&s, at(&s, 0.0, 0.0)).is_none());
    assert!(trail.reach(&s, Point::new(f64::INFINITY, 0.0)).is_none());
    assert!(Scale::new(s.grid, true, 0.0, Diagonal::Simple).is_none());
}
