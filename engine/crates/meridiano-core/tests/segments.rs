use meridiano_core::{Point, Segment};

fn seg(ax: f64, ay: f64, bx: f64, by: f64) -> Segment {
    Segment::new(Point::new(ax, ay), Point::new(bx, by))
}

#[test]
fn projeta_dentro_nas_pontas_e_no_segmento_degenerado() {
    let s = seg(0.0, 0.0, 10.0, 0.0);
    let inside = s.project(Point::new(4.0, 3.0));
    assert_eq!((inside.t, inside.point, inside.distance), (0.4, Point::new(4.0, 0.0), 3.0));
    assert_eq!(s.project(Point::new(-3.0, 4.0)).distance, 5.0);
    assert_eq!(s.project(Point::new(13.0, 4.0)).t, 1.0);
    assert_eq!(seg(1.0, 1.0, 1.0, 1.0).project(Point::new(4.0, 5.0)).distance, 5.0);
}

#[test]
fn raio_paralelo_colinear_e_de_costas() {
    let right = Point::new(1.0, 0.0);
    let from = Point::new(0.0, 0.0);
    assert_eq!(seg(5.0, -1.0, 5.0, 1.0).ray(from, right), 5.0);
    assert_eq!(seg(5.0, 1.0, 5.0, -1.0).ray(from, right), 5.0);
    assert_eq!(seg(0.0, 1.0, 9.0, 1.0).ray(from, right), f64::INFINITY);
    assert_eq!(seg(8.0, 0.0, 3.0, 0.0).ray(from, right), 3.0);
    assert_eq!(seg(-1.0, 0.0, 9.0, 0.0).ray(from, right), 0.0);
    assert_eq!(seg(-9.0, 0.0, -1.0, 0.0).ray(from, right), f64::INFINITY);
    assert_eq!(seg(-5.0, -1.0, -5.0, 1.0).ray(from, right), f64::INFINITY);
}

#[test]
fn encostar_na_travessia_conta() {
    let s = seg(0.0, 0.0, 0.0, 10.0);
    assert!(s.meets(Point::new(-5.0, 0.0), Point::new(5.0, 0.0)));
    assert!(s.meets(Point::new(-5.0, 5.0), Point::new(0.0, 5.0)));
    assert!(!s.meets(Point::new(-5.0, 5.0), Point::new(-1.0, 5.0)));
    assert!(!s.meets(Point::new(0.0, 5.0), Point::new(0.0, 5.0)));
}

#[test]
fn recorta_os_vaos() {
    let s = seg(0.0, 0.0, 10.0, 0.0);
    let cut = |openings: &[(f64, f64)]| {
        let mut kept = Vec::new();
        s.cut(openings.iter().copied(), |s| kept.push((s.a.x, s.b.x)));
        kept
    };
    assert_eq!(cut(&[]), [(0.0, 10.0)]);
    assert_eq!(cut(&[(0.25, 0.5)]), [(0.0, 2.5), (5.0, 10.0)]);
    assert_eq!(cut(&[(0.0, 0.25), (0.75, 1.0)]), [(2.5, 7.5)]);
    assert_eq!(cut(&[(0.0, 1.0)]), []);
}
