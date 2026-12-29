use dndicas_desktop::window::Area;
use dndicas_desktop::windows::layout::{capture, monitor_of, resolve, Frame, Monitor, SavedPlacement};

const fn area(x: i32, y: i32, width: u32, height: u32) -> Area {
    Area { x, y, width, height }
}

fn monitor(name: &str, work: Area, scale: f64) -> Monitor {
    Monitor { name: Some(name.into()), work, scale }
}

const MAIN: Area = area(100, 100, 1280, 800);
const NONE: Frame = Frame { width: 0, height: 0 };

fn desk() -> Vec<Monitor> {
    vec![monitor("A", area(0, 0, 1920, 1040), 1.0), monitor("B", area(-2560, -200, 2560, 1400), 1.5)]
}

#[test]
fn volta_ao_mesmo_lugar_inclusive_com_coordenada_negativa() {
    let desk = desk();
    let window = area(-2000, 10, 900, 750);
    let screen = monitor_of(&window, &desk).unwrap();
    assert_eq!(screen.name.as_deref(), Some("B"));
    let saved = capture(window, true, screen);
    assert_eq!((saved.width, saved.height, saved.maximized), (600.0, 500.0, true));
    assert_eq!(resolve(&saved, &desk, Some(&MAIN), NONE), Some(window));
}

#[test]
fn usa_a_escala_de_agora() {
    let before = [monitor("A", area(0, 0, 1920, 1040), 1.0)];
    let saved = capture(area(100, 50, 600, 400), false, &before[0]);
    let now = [monitor("A", area(0, 0, 3840, 2080), 2.0)];
    assert_eq!(resolve(&saved, &now, None, NONE), Some(area(200, 100, 1200, 800)));
}

#[test]
fn sem_o_monitor_salvo_abre_no_centro_do_da_principal() {
    let saved = capture(area(-2000, 10, 900, 750), false, &desk()[1]);
    let left = [monitor("C", area(1920, 0, 1000, 1000), 1.0), monitor("A", area(0, 0, 1920, 1040), 1.0)];
    assert_eq!(resolve(&saved, &left, Some(&MAIN), NONE), Some(area(660, 270, 600, 500)));
}

#[test]
fn reconhece_o_monitor_que_trocou_de_nome() {
    let saved = capture(area(-2000, 10, 900, 750), false, &desk()[1]);
    let renamed = [monitor("B", area(0, 0, 1920, 1040), 1.0), monitor("A", area(-2560, -200, 2560, 1400), 1.5)];
    assert_eq!(resolve(&saved, &renamed, Some(&MAIN), NONE), Some(area(-2000, 10, 900, 750)));
}

#[test]
fn a_janela_inteira_cabe_na_area_util() {
    let screen = [monitor("A", area(0, 40, 800, 600), 1.0)];
    let saved = capture(area(700, 500, 1000, 900), false, &screen[0]);
    let frame = Frame { width: 16, height: 39 };
    assert_eq!(resolve(&saved, &screen, None, frame), Some(area(0, 40, 784, 561)));
}

#[test]
fn recusa_medida_corrompida_e_falta_de_monitores() {
    let good = capture(area(0, 0, 600, 400), false, &desk()[0]);
    let broken: Vec<SavedPlacement> = vec![
        SavedPlacement { width: 0.0, ..good.clone() },
        SavedPlacement { height: 1e9, ..good.clone() },
        SavedPlacement { x: f64::NAN, ..good.clone() },
    ];
    for saved in broken {
        assert_eq!(resolve(&saved, &desk(), Some(&MAIN), NONE), None);
    }
    assert_eq!(resolve(&good, &[], Some(&MAIN), NONE), None);
    assert_eq!(resolve(&good, &[monitor("A", area(0, 0, 0, 0), 1.0)], None, NONE), None);
}
