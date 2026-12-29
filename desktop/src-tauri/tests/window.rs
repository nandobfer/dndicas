use dndicas_desktop::window::{
    fit, load_outcome, read_placement, webview_supported, Action, Area, Failure, LoadState, Outcome, Page, Placement, DOWNLOAD_GRACE_MS,
    LOAD_TIMEOUT_MS,
};
use url::Url;

const SCREEN: Area = Area { x: 0, y: 0, width: 1920, height: 1040 };

fn home() -> Url {
    Url::parse("https://dndicas.com.br/").unwrap()
}

fn table() -> Url {
    Url::parse("https://dndicas.com.br/campanhas/1?mesa=1").unwrap()
}

fn placement(x: i32, y: i32, width: u32, height: u32) -> Placement {
    Placement { area: Area { x, y, width, height }, maximized: false }
}

fn failure(action: Action) -> Option<Failure> {
    match action {
        Action::ShowFailure { failure, .. } => Some(failure),
        _ => None,
    }
}

fn step(action: Action) -> u64 {
    match action {
        Action::ShowFailure { step, .. } => step,
        other => panic!("esperava uma falha, veio {other:?}"),
    }
}

#[test]
fn abre_a_tela_local_depois_o_site() {
    let mut load = LoadState::default();
    load.started(Page::Bootstrap, &home(), 0);
    load.committed(Page::Bootstrap);
    assert_eq!(load.completed(1, Outcome::Loaded, 0), Action::OpenSite);
    load.started(Page::Site, &home(), 10);
    load.committed(Page::Site);
    assert_eq!(load.tick(10 + LOAD_TIMEOUT_MS), Action::None, "conteúdo já visível não vence");
    assert_eq!(load.completed(1, Outcome::Loaded, 0), Action::Ready);
}

#[test]
fn falha_mostra_a_recuperacao_e_volta_ao_mesmo_endereco() {
    let mut load = LoadState::default();
    load.started(Page::Site, &table(), 0);
    assert_eq!(failure(load.completed(1, Outcome::Failed(Failure::Network), 0)), Some(Failure::Network));
    load.started(Page::Bootstrap, &home(), 1);
    load.committed(Page::Bootstrap);
    assert_eq!(load.completed(1, Outcome::Loaded, 0), Action::None, "espera a pessoa em vez de tentar em laço");
    assert_eq!(load.retry(home()), table());
    load.started(Page::Site, &table(), 2);
    assert_eq!(load.completed(1, Outcome::Loaded, 0), Action::Ready);
}

#[test]
fn site_sem_resposta_vence_uma_vez() {
    let mut load = LoadState::default();
    load.started(Page::Site, &home(), 100);
    assert_eq!(load.tick(99 + LOAD_TIMEOUT_MS), Action::None);
    assert_eq!(failure(load.tick(100 + LOAD_TIMEOUT_MS)), Some(Failure::Timeout));
    assert_eq!(load.tick(200 + LOAD_TIMEOUT_MS), Action::None);
    load.started(Page::Bootstrap, &home(), 0);
    assert_eq!(load.completed(1, Outcome::Dropped, 0), Action::None, "fim tardio da navegação vencida");
}

#[test]
fn navegacao_trocada_nao_e_falha_e_queda_da_pagina_e() {
    let mut load = LoadState::default();
    load.started(Page::Site, &table(), 0);
    load.committed(Page::Site);
    assert_eq!(load.completed(1, Outcome::Dropped, 0), Action::None);
    assert_eq!(failure(load.crashed()), Some(Failure::Crash));
    assert_eq!(load.retry(home()), table());
}

/// Site aberto na navegação 1 e outra, a 2, em andamento para a mesa.
fn reloading() -> LoadState {
    let mut load = LoadState::default();
    load.started(Page::Site, &home(), 0);
    load.identified(1);
    load.committed(Page::Site);
    assert_eq!(load.completed(1, Outcome::Loaded, 5), Action::Ready);
    load.started(Page::Site, &table(), 10);
    load.identified(2);
    load
}

#[test]
fn conexao_abortada_com_o_site_aberto_oferece_nova_tentativa() {
    let mut load = reloading();
    assert_eq!(load.completed(2, load_outcome(false, 0, 9), 20), Action::None);
    assert_eq!(load.tick(19 + DOWNLOAD_GRACE_MS), Action::None);
    assert_eq!(failure(load.tick(20 + DOWNLOAD_GRACE_MS)), Some(Failure::Network));
    assert_eq!(load.tick(21 + DOWNLOAD_GRACE_MS), Action::None);
    assert_eq!(load.retry(home()), table());
}

#[test]
fn falha_decidida_nao_interrompe_navegacao_mais_recente() {
    let mut load = reloading();
    load.completed(2, Outcome::Aborted, 20);
    let old = step(load.tick(20 + DOWNLOAD_GRACE_MS));
    assert!(load.still_applies(old), "sem nada novo, a recuperação aparece");
    // A pessoa volta no histórico antes de a decisão ser aplicada. O número do WebView2 ainda nem chegou.
    load.started(Page::Site, &home(), 2_030);
    assert!(!load.still_applies(old));
    load.identified(3);
    assert!(!load.still_applies(old));
    assert_eq!(
        load.completed(3, Outcome::Failed(Failure::Network), 2_040),
        Action::ShowFailure { failure: Failure::Network, step: old + 1 }
    );
    assert!(load.still_applies(old + 1), "a falha da navegação nova continua valendo");
}

#[test]
fn site_que_aparece_no_limite_do_prazo_fica_na_tela() {
    let mut load = LoadState::default();
    load.started(Page::Site, &home(), 0);
    let late = step(load.tick(LOAD_TIMEOUT_MS));
    load.committed(Page::Site);
    assert!(!load.still_applies(late));
}

#[test]
fn fim_de_navegacao_substituida_nao_derruba_a_atual() {
    let mut load = reloading();
    for error in [9, 13, 14] {
        assert_eq!(load.completed(1, load_outcome(false, 0, error), 20), Action::None);
    }
    assert_eq!(load.tick(60_000), Action::None);
    assert_eq!(load.completed(2, Outcome::Loaded, 60_001), Action::Ready);
}

#[test]
fn download_nao_e_falha_em_qualquer_ordem_dos_avisos() {
    let mut before = reloading();
    before.downloading(&table(), 15);
    assert_eq!(before.completed(2, Outcome::Aborted, 20), Action::None);
    assert_eq!(before.tick(60_000), Action::None);
    let mut after = reloading();
    assert_eq!(after.completed(2, Outcome::Aborted, 20), Action::None);
    after.downloading(&table(), 25);
    assert_eq!(after.tick(60_000), Action::None);
    let mut other = reloading();
    other.downloading(&home(), 15);
    assert_eq!(other.completed(2, Outcome::Aborted, 20), Action::None);
    assert_eq!(failure(other.tick(60_000)), Some(Failure::Network), "download de outro endereço não explica a queda");
}

#[test]
fn classifica_o_desfecho_do_webview() {
    assert_eq!(load_outcome(true, 200, 0), Outcome::Loaded);
    assert_eq!(load_outcome(false, 404, 0), Outcome::Loaded);
    assert_eq!(load_outcome(false, 503, 0), Outcome::Failed(Failure::Unavailable));
    assert_eq!(load_outcome(false, 0, 13), Outcome::Failed(Failure::Network));
    assert_eq!(load_outcome(false, 0, 9), Outcome::Aborted);
    assert_eq!(load_outcome(false, 0, 14), Outcome::Dropped);
}

#[test]
fn a_janela_volta_sempre_visivel() {
    assert_eq!(fit(placement(100, 80, 1280, 800), &[SCREEN]), Some(placement(100, 80, 1280, 800)));
    assert_eq!(fit(placement(1800, 900, 1280, 800), &[SCREEN]), Some(placement(640, 240, 1280, 800)));
    assert_eq!(fit(placement(-3000, 0, 1000, 800), &[SCREEN]), Some(placement(460, 120, 1000, 800)), "monitor desligado");
    assert_eq!(fit(placement(0, 0, 4000, 3000), &[SCREEN]), Some(placement(0, 0, 1920, 1040)));
    let second = Area { x: -1280, y: 0, width: 1280, height: 720 };
    assert_eq!(fit(placement(-1200, 10, 800, 600), &[SCREEN, second]), Some(placement(-1200, 10, 800, 600)));
    assert_eq!(fit(placement(0, 0, 10, 10), &[SCREEN]), None);
    assert_eq!(fit(placement(0, 0, 1280, 800), &[]), None);
}

#[test]
fn medida_salva_sobrevive_e_arquivo_corrompido_e_ignorado() {
    let saved = Placement { maximized: true, ..placement(1, 2, 1280, 800) };
    assert_eq!(read_placement(&serde_json::to_string(&saved).unwrap()), Some(saved));
    for text in ["", "{", "{\"area\":null}"] {
        assert_eq!(read_placement(text), None);
    }
}

#[test]
fn exige_webview_atual() {
    assert!(webview_supported("131.0.2903.112"));
    assert!(!webview_supported("100.0.1185.36"));
    assert!(!webview_supported(""));
}
