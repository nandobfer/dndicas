use meridiano_core::{Bounds, Point, Segment, SpatialIndex};

fn wall(i: usize) -> Segment {
    let at = Point::new((i * 37 % 101) as f64 * 10.0, (i * 53 % 97) as f64 * 10.0);
    Segment::new(at, at.plus(Point::new((i % 3) as f64 * 8.0, (i % 4) as f64 * 8.0)))
}
fn touches(s: &Segment, b: &Bounds) -> bool {
    let own = Bounds::around(s.a, s.b, 0.0);
    own.min.x <= b.max.x && own.max.x >= b.min.x && own.min.y <= b.max.y && own.max.y >= b.min.y
}

#[test]
fn vazio_nao_acha_nada() {
    let index = SpatialIndex::new(Vec::new());
    let everywhere = Bounds::around(Point::new(-1e9, -1e9), Point::new(1e9, 1e9), 0.0);
    assert!(index.is_empty());
    assert!(!index.any(&everywhere, |_| true));
}

#[test]
fn acha_o_mesmo_que_a_busca_direta_e_descarta_o_que_esta_longe() {
    for count in [1, 12, 13, 200, 2500] {
        let walls: Vec<_> = (0..count).map(wall).collect();
        let index = SpatialIndex::new(walls.clone());
        assert_eq!(index.len(), count);
        for i in 0..60 {
            let at = Point::new((i * 17 % 100) as f64 * 10.0 + 3.0, (i * 29 % 100) as f64 * 10.0 + 3.0);
            let region = Bounds::around(at, at.plus(Point::new(40.0, 25.0)), 5.0);
            let mut visited = 0;
            let mut found = 0;
            index.any(&region, |s| {
                visited += 1;
                found += usize::from(touches(s, &region));
                false
            });
            assert_eq!(found, walls.iter().filter(|s| touches(s, &region)).count());
            assert!(count < 2500 || visited < count / 4, "{visited}");
        }
    }
}

#[test]
fn para_na_primeira_que_serve() {
    let index = SpatialIndex::new((0..50).map(wall).collect());
    let everywhere = Bounds::around(Point::new(-1e9, -1e9), Point::new(1e9, 1e9), 0.0);
    let mut visited = 0;
    assert!(index.any(&everywhere, |_| {
        visited += 1;
        visited == 3
    }));
    assert_eq!(visited, 3);
}
