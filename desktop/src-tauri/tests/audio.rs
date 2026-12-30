use dndicas_desktop::audio::{Audio, Hold, Keys, Modifier, Notice, Registration, Shortcut};
use dndicas_desktop::contracts::Refusal;

#[derive(Default)]
struct Fake {
    registered: Vec<String>,
    refuse: Option<Refusal>,
    stuck: bool,
}

impl Keys for Fake {
    fn register(&mut self, shortcut: &Shortcut, _: u32) -> Result<(), Refusal> {
        if let Some(refusal) = self.refuse {
            return Err(refusal);
        }
        self.registered.push(shortcut.as_str().into());
        Ok(())
    }
    fn unregister(&mut self, shortcut: &Shortcut) -> bool {
        if !self.stuck {
            self.registered.retain(|other| other != shortcut.as_str());
        }
        !self.stuck
    }
}

fn shortcut(raw: &str) -> Shortcut {
    Shortcut::parse(raw).unwrap()
}

/// A mesma lista é conferida na página (`tests/frontend/desktop/audio.test.tsx`).
#[test]
fn aceita_so_combinacoes_que_nao_tomam_teclas_de_escrita() {
    let cases: serde_json::Value = serde_json::from_str(include_str!("fixtures/shortcuts.json")).unwrap();
    let list = |name: &str| cases[name].as_array().unwrap().iter().map(|raw| raw.as_str().unwrap().to_owned()).collect::<Vec<_>>();
    for raw in list("valid") {
        assert_eq!(Shortcut::parse(&raw).map(|shortcut| shortcut.as_str().to_owned()), Ok(raw));
    }
    for raw in list("invalid") {
        assert_eq!(Shortcut::parse(&raw), Err(Refusal::Invalid), "{raw}");
    }
}

#[test]
fn trocar_a_combinacao_deixa_um_registro_e_ignora_avisos_do_anterior() {
    let (mut keys, mut audio) = (Fake::default(), Audio::default());
    let first = audio.register(&mut keys, 0, shortcut("Ctrl+KeyM")).unwrap();
    assert!(audio.changed(first, true).is_some());
    let second = audio.register(&mut keys, 0, shortcut("F9")).unwrap();
    assert_ne!(first, second);
    assert_eq!(keys.registered, ["F9"]);
    assert_eq!(audio.status(true).registration, Some(Registration { id: second, held: false }));
    assert_eq!((audio.changed(first, false), audio.changed(first, true)), (None, None));
    assert_eq!(audio.unregister(&mut keys, first), Ok(()), "o pedido atrasado não derruba o atual");
    assert_eq!(keys.registered, ["F9"]);
    assert_eq!(audio.unregister(&mut keys, second), Ok(()));
    assert!(keys.registered.is_empty());
    assert_eq!(audio.status(false).registration, None);
}

#[test]
fn pressao_e_soltura_avisam_uma_vez_e_em_ordem() {
    let (mut keys, mut audio) = (Fake::default(), Audio::default());
    let id = audio.register(&mut keys, 0, shortcut("F9")).unwrap();
    assert_eq!(audio.changed(id, false), None, "soltura sem pressão");
    assert_eq!(audio.changed(id, true), Some(Notice { id, sequence: 1, held: true }));
    assert_eq!(audio.changed(id, true), None, "repetição da tecla");
    assert_eq!(audio.status(true).registration, Some(Registration { id, held: true }));
    assert_eq!(audio.changed(id, false), Some(Notice { id, sequence: 2, held: false }));
}

#[test]
fn soltar_qualquer_modificador_antes_da_tecla_encerra_a_fala() {
    let (mut keys, mut audio) = (Fake::default(), Audio::default());
    let id = audio.register(&mut keys, 0, shortcut("Ctrl+Shift+KeyM")).unwrap();
    for up in [Modifier::Ctrl, Modifier::Shift] {
        let press = audio.changed(id, true).unwrap();
        assert_eq!(audio.check(press, |key| key != Modifier::Alt), Hold::Held, "Alt não faz parte da combinação");
        let Hold::Released(notice) = audio.check(press, |key| key != up) else { panic!("continuou transmitindo") };
        assert_eq!((notice.held, notice.sequence), (false, press.sequence + 1));
        assert_eq!(audio.status(true).registration, Some(Registration { id, held: false }));
        assert_eq!(audio.check(press, |_| true), Hold::Over);
        assert_eq!(audio.changed(id, false), None, "a tecla principal sobe depois");
    }
    let old = audio.changed(id, true).unwrap();
    audio.changed(id, false);
    audio.changed(id, true);
    assert_eq!(audio.check(old, |_| false), Hold::Over, "a conferência antiga não solta a pressão nova");
    let alone = audio.register(&mut keys, 0, shortcut("F9")).unwrap();
    let press = audio.changed(alone, true).unwrap();
    assert_eq!(audio.check(press, |_| false), Hold::Held);
}

#[test]
fn combinacao_ocupada_nao_deixa_registro_e_permite_outra() {
    let (mut keys, mut audio) = (Fake::default(), Audio::default());
    audio.register(&mut keys, 0, shortcut("F8")).unwrap();
    for refusal in [Refusal::Conflict, Refusal::Failed] {
        keys.refuse = Some(refusal);
        assert_eq!(audio.register(&mut keys, 0, shortcut("F9")), Err(refusal));
        assert!(keys.registered.is_empty());
        assert_eq!(audio.status(true).registration, None);
    }
    keys.refuse = None;
    assert!(audio.register(&mut keys, 0, shortcut("F10")).is_ok());
}

#[test]
fn a_pagina_que_saiu_encerra_a_fala_e_nao_registra_mais() {
    let (mut keys, mut audio) = (Fake::default(), Audio::default());
    let page = audio.page();
    let id = audio.register(&mut keys, page, shortcut("F9")).unwrap();
    audio.changed(id, true);
    audio.page_gone(&mut keys);
    assert!(keys.registered.is_empty());
    assert_eq!(audio.changed(id, false), None);
    assert_eq!(audio.register(&mut keys, page, shortcut("F9")), Err(Refusal::Stale));
    assert!(audio.register(&mut keys, audio.page(), shortcut("F9")).is_ok());
}

#[test]
fn combinacao_que_o_windows_nao_solta_deixa_de_valer_e_e_tentada_de_novo() {
    let (mut keys, mut audio) = (Fake::default(), Audio::default());
    let id = audio.register(&mut keys, 0, shortcut("F9")).unwrap();
    audio.changed(id, true);
    keys.stuck = true;
    assert_eq!(audio.unregister(&mut keys, id), Err(Refusal::Failed));
    assert_eq!(audio.status(true).registration, None);
    assert_eq!(audio.changed(id, false), None);
    assert_eq!(audio.register(&mut keys, 0, shortcut("F10")), Err(Refusal::Failed), "nunca duas ao mesmo tempo");
    keys.stuck = false;
    assert!(audio.register(&mut keys, 0, shortcut("F10")).is_ok());
    assert_eq!(keys.registered, ["F10"]);
}
