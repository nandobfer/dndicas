use dndicas_desktop::auth::{valid_reference, ExternalAuth, LIFETIME_MS, MAX_OPENS};
use dndicas_desktop::contracts::Refusal;

fn reference(letter: char) -> String {
    letter.to_string().repeat(32)
}

#[test]
fn a_referencia_tem_formato_fechado() {
    assert!(valid_reference("abcdefghijklmnopqrstuvwxyzAB0-_9"));
    for raw in ["", "curta", &"a".repeat(33), "abcdefghijklmnopqrstuvwxyzAB0/&?", "abcdefghijklmnopqrstuvwxyzAB0 \n9"] {
        assert!(!valid_reference(raw), "{raw}");
        assert_eq!(ExternalAuth::default().open(raw, 0), Err(Refusal::Invalid));
    }
}

#[test]
fn tentativa_nova_descarta_a_anterior_e_a_resposta_tardia_dela() {
    let mut auth = ExternalAuth::default();
    auth.open(&reference('a'), 0).unwrap();
    auth.open(&reference('b'), 10).unwrap();
    assert_eq!(auth.finish(&reference('a'), 20), Err(Refusal::Stale));
    assert_eq!(auth.finish(&reference('b'), 30), Ok(()));
}

#[test]
fn cancelada_ou_concluida_so_termina_uma_vez() {
    let mut auth = ExternalAuth::default();
    assert_eq!(auth.finish(&reference('a'), 0), Err(Refusal::Stale));
    auth.open(&reference('a'), 0).unwrap();
    assert_eq!(auth.finish(&reference('a'), 1), Ok(()));
    assert_eq!(auth.finish(&reference('a'), 2), Err(Refusal::Stale));
}

#[test]
fn vencida_nao_reabre_nem_conclui() {
    let mut auth = ExternalAuth::default();
    auth.open(&reference('a'), 5).unwrap();
    assert_eq!(auth.open(&reference('a'), 4 + LIFETIME_MS), Ok(()));
    assert_eq!(auth.finish(&reference('a'), 5 + LIFETIME_MS), Err(Refusal::Stale));
    auth.open(&reference('b'), 0).unwrap();
    assert_eq!(auth.open(&reference('b'), LIFETIME_MS), Err(Refusal::Stale));
}

#[test]
fn reabrir_a_mesma_tentativa_tem_limite() {
    let mut auth = ExternalAuth::default();
    for _ in 0..MAX_OPENS {
        assert_eq!(auth.open(&reference('a'), 0), Ok(()));
    }
    assert_eq!(auth.open(&reference('a'), 0), Err(Refusal::TooMany));
}
