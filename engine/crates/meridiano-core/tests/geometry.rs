use meridiano_core::{hypot, round_half_up, Grid, Point, Rotation, Snap};

fn grid(rotation: f64) -> Grid {
    Grid::new(Point::new(37.0, -49.0), 100.0, Rotation::from_degrees(rotation)).unwrap()
}
fn near(a: Point, b: Point) {
    assert!((a.x - b.x).abs() < 1e-9 && (a.y - b.y).abs() < 1e-9, "{a:?} != {b:?}");
}

#[test]
fn arredonda_como_o_javascript() {
    for (n, expected) in [
        (0.5, 1.0),
        (-0.5, 0.0),
        (-1.5, -1.0),
        (2.5, 3.0),
        (0.49999999999999994, 0.0),
        (-0.5000000000000001, -1.0),
        (-1e-20, 0.0),
        (1e300, 1e300),
    ] {
        assert_eq!(round_half_up(n), expected, "{n}");
    }
}

#[test]
fn hipotenusa_nao_estoura_nem_perde_o_zero() {
    assert_eq!(hypot(3.0, -4.0), 5.0);
    assert_eq!(hypot(0.0, 0.0), 0.0);
    assert!(hypot(1e200, 1e200).is_finite());
    assert!(hypot(f64::NAN, 1.0).is_nan());
}

#[test]
fn vai_ao_mundo_e_volta_com_rotacao() {
    for rotation in [0.0, 32.0, -17.35, 360.0, -360.0] {
        let g = grid(rotation);
        for p in [Point::new(-1.99, 1.04), Point::new(0.0, 0.0), Point::new(128.3, -64.9)] {
            near(g.to_grid(g.to_world(p)), p);
        }
    }
}

#[test]
fn ponto_sobre_a_linha_fica_na_celula_certa_apesar_da_rotacao() {
    for rotation in [0.0, 32.0, -17.35, 45.0] {
        let g = grid(rotation);
        for n in -20..20 {
            let line = Point::new(f64::from(n), f64::from(-n));
            assert_eq!(g.cell(g.to_world(line)), line, "{rotation} {n}");
        }
        assert_eq!(g.cell(g.to_world(Point::new(-0.001, 0.999))), Point::new(-1.0, 0.0));
    }
}

#[test]
fn o_cruzamento_atrai_ate_oito_pixels_sem_passar_de_um_quarto_da_celula() {
    let g = grid(32.0);
    let close = g.to_world(Point::new(-1.99, 1.04));
    near(g.to_grid(g.snap(close, Snap::Edges, 1.0)), Point::new(-2.0, 1.0));
    // De perto, os mesmos 4% da célula passam de 8 pixels: sobra a aresta.
    near(g.to_grid(g.snap(close, Snap::Edges, 16.0)), Point::new(-2.0, 1.04));
    // De longe, 8 pixels cobrem a célula inteira: quem limita é o quarto.
    near(g.to_grid(g.snap(g.to_world(Point::new(-1.66, 0.98)), Snap::Edges, 0.001)), Point::new(-1.66, 1.0));
    near(g.to_grid(g.snap(close, Snap::Center, 1.0)), Point::new(-1.5, 1.5));
}

#[test]
fn recusa_medidas_que_nao_formam_grade() {
    let origin = Point::new(0.0, 0.0);
    for size in [0.0, -1.0, f64::NAN, f64::INFINITY] {
        assert!(Grid::new(origin, size, Rotation::NONE).is_none());
    }
    assert!(Grid::new(Point::new(f64::NAN, 0.0), 70.0, Rotation::NONE).is_none());
    assert!(Grid::new(origin, 70.0, Rotation { cos: f64::NAN, sin: 0.0 }).is_none());
}
