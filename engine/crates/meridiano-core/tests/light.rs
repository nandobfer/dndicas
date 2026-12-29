use meridiano_core::light::{falloff, Area, Field, Lamp, Painter, Tone, CHANNELS};
use meridiano_core::{Point, Rotation, Segment, SpatialIndex};

const RED: [f64; 3] = [1.0, 0.0, 0.0];
const BLUE: [f64; 3] = [0.0, 0.0, 1.0];
const WHITE: [f64; 3] = [1.0; 3];
const DARK: Tone = Tone { base: 0.0, level: 0.42, floor: 0.42, color: WHITE };

fn lamp(x: f64, color: [f64; 3]) -> Lamp {
    Lamp { origin: Point::new(x, 50.5), radius: 40.0, bright: 20.0, power: 1.0, color, facing: Rotation { cos: 1.0, sin: 0.0 }, cone: None }
}
fn wall(ax: f64, ay: f64, bx: f64, by: f64) -> Segment {
    Segment::new(Point::new(ax, ay), Point::new(bx, by))
}
fn at(x: f64, y: f64) -> Area {
    Area { x, y, width: 1, height: 1, step: 1 }
}
fn mix(lamps: &[Lamp], walls: &[Segment], area: &Area) -> Vec<f32> {
    let index = SpatialIndex::new(walls.to_vec());
    let fields: Vec<_> = lamps.iter().map(|l| Field::new(*l, &index)).collect();
    let mut out = vec![9.0; area.columns() * area.rows() * CHANNELS];
    Painter::default().channels(&fields, area, None, &mut out);
    out
}
fn master(lamps: &[Lamp], walls: &[Segment], tone: &Tone, area: &Area) -> Vec<u8> {
    let index = SpatialIndex::new(walls.to_vec());
    let fields: Vec<_> = lamps.iter().map(|l| Field::new(*l, &index)).collect();
    let mut out = vec![9; area.columns() * area.rows() * 4];
    Painter::default().master(&fields, tone, area, &mut out);
    out
}

#[test]
fn a_parede_apaga_so_a_fonte_que_ela_tapa() {
    let (blocked, free) = (lamp(20.5, RED), lamp(80.5, BLUE));
    let between = [wall(40.0, 0.0, 40.0, 100.0)];
    let point = at(55.0, 50.0);
    // Sem parede, as duas chegam. Com ela, a vermelha some por inteiro e a azul fica intacta.
    assert!(mix(&[blocked, free], &[], &point)[0] > 0.0);
    let found = mix(&[blocked, free], &between, &point);
    assert_eq!(found[0], 0.0);
    assert_eq!(found, mix(&[free], &[], &point));
    assert_eq!(found[2], falloff(25.0, 20.0, 40.0) as f32);
    assert_eq!(master(&[blocked, free], &between, &DARK, &point), master(&[free], &[], &DARK, &point));
}

#[test]
fn a_porta_aberta_deixa_passar_so_pelo_vao() {
    let torch = lamp(20.5, WHITE);
    let closed = [wall(40.0, 0.0, 40.0, 100.0)];
    let open = [wall(40.0, 0.0, 40.0, 45.0), wall(40.0, 56.0, 40.0, 100.0)];
    assert_eq!(mix(&[torch], &closed, &at(50.0, 50.0))[3], 0.0);
    assert!(mix(&[torch], &open, &at(50.0, 50.0))[3] > 0.0);
    assert_eq!(mix(&[torch], &open, &at(45.0, 30.0))[3], 0.0);
}

#[test]
fn parede_na_linha_da_fonte_so_tapa_o_que_vem_depois() {
    let torch = lamp(20.5, WHITE);
    let aligned = [wall(30.0, 50.5, 35.0, 50.5)];
    assert!(mix(&[torch], &aligned, &at(28.0, 50.0))[3] > 0.0);
    assert_eq!(mix(&[torch], &aligned, &at(36.0, 50.0))[3], 0.0);
    assert!(mix(&[torch], &aligned, &at(36.0, 52.0))[3] > 0.0);
}

#[test]
fn o_cone_respeita_a_direcao_e_a_abertura() {
    let half = 45f64.to_radians();
    let torch = Lamp { facing: Rotation { cos: 0.0, sin: 1.0 }, cone: Some(half.cos()), ..lamp(50.5, WHITE) };
    for (x, y, seen) in [(50.0, 70.0, true), (60.0, 60.0, true), (61.0, 60.0, false), (50.0, 30.0, false), (70.0, 50.0, false)] {
        assert_eq!(mix(&[torch], &[], &at(x, y))[3] > 0.0, seen, "{x}, {y}");
    }
}

#[test]
fn a_orla_volta_ao_piso_sem_corte_nem_anel() {
    let line = Area { x: 50.0, y: 50.0, width: 60, height: 1, step: 1 };
    for power in [1.0, 0.5, 0.3] {
        let torch = Lamp { power, ..lamp(50.5, WHITE) };
        let row: Vec<_> = master(&[torch], &[], &DARK, &line).chunks_exact(4).map(|p| i32::from(p[0])).collect();
        assert!((f64::from(row[0]) - 255.0 * power).abs() <= 1.0, "centro com {power}: {row:?}");
        assert_eq!(row[45], 107);
        assert!((row[40] - row[41]).abs() <= 1, "limite do raio com {power}: {row:?}");
        if power == 1.0 {
            assert!(row.iter().all(|n| *n > 107 - 16), "{row:?}");
        }
    }
}

#[test]
fn sem_fontes_vale_o_ambiente_e_o_piso() {
    let area = at(0.0, 0.0);
    assert_eq!(master(&[], &[], &DARK, &area), [107, 107, 107, 255]);
    let day = Tone { base: 1.0, level: 1.0, floor: 0.42, color: WHITE };
    assert_eq!(master(&[], &[], &day, &area), [255, 255, 255, 255]);
    let red = Tone { base: 0.0, level: 0.42, floor: 0.42, color: RED };
    assert_eq!(master(&[], &[], &red, &area), [107, 107, 107, 255]);
}

#[test]
fn a_resolucao_reduzida_amostra_pontos_da_total() {
    let torch = lamp(20.5, WHITE);
    let walls = [wall(30.0, 40.0, 33.0, 70.0)];
    let full = master(&[torch], &walls, &DARK, &Area { x: 0.0, y: 30.0, width: 60, height: 45, step: 1 });
    for step in [2u32, 4, 8, 16] {
        let area = Area { x: 0.0, y: 30.0, width: 60, height: 45, step };
        let small = master(&[torch], &walls, &DARK, &area);
        for row in 0..area.rows() {
            for column in 0..area.columns() {
                let pick = |i: usize, size: usize| (i * step as usize + step as usize / 2).min(size - 1);
                let (i, k) = ((row * area.columns() + column) * 4, (pick(row, 45) * 60 + pick(column, 60)) * 4);
                assert_eq!(small[i..i + 4], full[k..k + 4], "1:{step} em {column}, {row}");
            }
        }
    }
}
