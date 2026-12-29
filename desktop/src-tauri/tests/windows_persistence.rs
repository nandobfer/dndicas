use dndicas_desktop::window::Area;
use dndicas_desktop::windows::layout::SavedPlacement;
use dndicas_desktop::windows::persistence::{Layouts, SavedWindow, MAX_CONTEXTS, MAX_WINDOWS};
use dndicas_desktop::windows::Kind;

fn window(key: &str) -> SavedWindow {
    let placement = SavedPlacement {
        monitor: Some("A".into()),
        work: Area { x: 0, y: 0, width: 1920, height: 1040 },
        x: 10.0,
        y: 20.0,
        width: 600.0,
        height: 500.0,
        maximized: false,
    };
    SavedWindow { key: key.into(), kind: Kind::Sheet, detached: true, zoom: Some(1.2), placement: Some(placement) }
}

fn keys(layouts: &Layouts, context: &str) -> Vec<String> {
    layouts.windows(context).iter().map(|window| window.key.clone()).collect()
}

#[test]
fn grava_e_le_por_contexto_na_ordem_de_uso() {
    let mut layouts = Layouts::default();
    for key in ["a", "b", "a"] {
        layouts.keep("conta1:campanha", window(key));
    }
    layouts.keep("conta2:campanha", window("c"));
    let read = Layouts::read(&layouts.write());
    assert_eq!(read, layouts);
    assert_eq!(keys(&read, "conta1:campanha"), ["b", "a"]);
    assert_eq!(keys(&read, "conta2:campanha"), ["c"]);
    assert!(read.windows("outra").is_empty());
}

#[test]
fn descarta_so_a_entrada_invalida() {
    let mut layouts = Layouts::default();
    for key in ["boa", "sem-posicao", "ruim", "chave"] {
        layouts.keep("c", window(key));
    }
    let mut file: serde_json::Value = serde_json::from_str(&layouts.write()).unwrap();
    let windows = &mut file["contexts"][0]["windows"];
    windows[1]["placement"]["width"] = "larga".into();
    windows[1]["zoom"] = 90.into();
    windows[2]["kind"] = "outra".into();
    windows[3]["key"] = "../fora".into();
    let read = Layouts::read(&file.to_string());
    assert_eq!(keys(&read, "c"), ["boa", "sem-posicao"]);
    let kept = read.window("c", "sem-posicao").unwrap();
    assert_eq!((kept.placement.clone(), kept.zoom), (None, None));
}

#[test]
fn arquivo_ilegivel_ou_de_outra_versao_comeca_vazio() {
    let mut layouts = Layouts::default();
    layouts.keep("c", window("a"));
    let other = layouts.write().replace("\"version\":1", "\"version\":2");
    for text in ["", "{", "[]", "null", other.as_str()] {
        assert_eq!(Layouts::read(text), Layouts::default(), "{text}");
    }
}

#[test]
fn tem_tamanho_limitado_e_guarda_os_mais_recentes() {
    let mut layouts = Layouts::default();
    for index in 0..=MAX_WINDOWS {
        layouts.keep("c0", window(&format!("w{index}")));
    }
    assert_eq!(layouts.windows("c0").len(), MAX_WINDOWS);
    assert!(layouts.window("c0", "w0").is_none());
    for index in 1..=MAX_CONTEXTS {
        layouts.keep(&format!("c{index}"), window("a"));
    }
    assert!(layouts.windows("c0").is_empty());
    assert_eq!(layouts.windows("c1").len(), 1);
}

#[test]
fn muda_e_redefine_so_o_que_foi_pedido() {
    let mut layouts = Layouts::default();
    layouts.keep("c", window("a"));
    layouts.keep("c", window("b"));
    layouts.keep("d", window("a"));
    assert!(layouts.change("c", "a", |window| window.detached = false));
    assert!(!layouts.change("c", "x", |window| window.detached = false));
    assert_eq!(keys(&layouts, "c"), ["a", "b"]);
    assert!(!layouts.window("c", "a").unwrap().detached);
    assert!(layouts.window("d", "a").unwrap().detached);
    layouts.reset("c");
    assert!(layouts.windows("c").is_empty());
    assert_eq!(layouts.windows("d").len(), 1);
}
