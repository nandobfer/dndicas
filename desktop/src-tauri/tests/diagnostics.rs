use dndicas_desktop::contracts::{Refusal, Signal};
use dndicas_desktop::diagnostics::{private_total, Diagnostics, Sample, Usage, SAMPLE_EVERY_MS};

#[test]
fn interface_e_mesa_contam_so_a_primeira_vez() {
    let mut diagnostics = Diagnostics::new(3);
    diagnostics.interface_ready(900);
    diagnostics.interface_ready(5_000);
    diagnostics.mark(Signal::TableUsable, 2_000);
    diagnostics.mark(Signal::TableUsable, 9_000);
    let report = diagnostics.report(10_000);
    assert_eq!((report.launches, report.interface_ms, report.table_ms, report.uptime_ms), (3, Some(900), Some(2_000), 10_000));
}

#[test]
fn separa_login_e_reconexao_por_desfecho() {
    let mut diagnostics = Diagnostics::new(1);
    for signal in [Signal::AuthStarted, Signal::AuthCancelled, Signal::AuthStarted, Signal::AuthFailedExchange] {
        diagnostics.mark(signal, 0);
    }
    for signal in [Signal::ConnectionLost, Signal::ConnectionRestored, Signal::ConnectionLost, Signal::ConnectionFailed] {
        diagnostics.mark(signal, 0);
    }
    diagnostics.page_failed();
    let report = diagnostics.report(0);
    assert_eq!((report.auth.started, report.auth.cancelled, report.auth.failed_exchange, report.auth.completed), (2, 1, 1, 0));
    assert_eq!((report.recovery.lost, report.recovery.restored, report.recovery.failed, report.recovery.page_failures), (2, 1, 1, 1));
}

#[test]
fn coleta_so_com_a_janela_ativa_e_no_intervalo() {
    let mut diagnostics = Diagnostics::default();
    assert!(!diagnostics.sample_due(false, 0));
    assert!(diagnostics.sample_due(true, 1));
    diagnostics.sampled(Some(Sample { main: Some(1), webview: vec![(1, Some(1))] }));
    assert!(!diagnostics.sample_due(true, SAMPLE_EVERY_MS));
    assert!(diagnostics.sample_due(true, 1 + SAMPLE_EVERY_MS));
    assert!(!diagnostics.sample_due(true, 1 + 2 * SAMPLE_EVERY_MS), "a anterior ainda não respondeu");
    let samples = diagnostics.report(0).samples;
    assert_eq!((samples.taken, samples.unavailable, samples.dropped), (1, 0, 1));
}

#[test]
fn guarda_o_pico_e_nao_repete_valor_velho() {
    let mut diagnostics = Diagnostics::default();
    let sample = |main, webview| Some(Sample { main: Some(main), webview: vec![(7, Some(webview))] });
    diagnostics.sampled(sample(100, 900));
    diagnostics.sampled(sample(60, 400));
    let report = diagnostics.report(0);
    assert_eq!(report.main_memory, Some(Usage { current: 60, peak: 100 }));
    assert_eq!(report.webview_memory, Some(Usage { current: 400, peak: 900 }));
    diagnostics.sampled(None);
    let report = diagnostics.report(0);
    assert_eq!((report.main_memory, report.webview_memory, report.webview_processes), (None, None, None));
    assert_eq!((report.samples.taken, report.samples.unavailable), (2, 1));
}

#[test]
fn processo_repetido_conta_uma_vez_e_leitura_parcial_fica_indisponivel() {
    assert_eq!(private_total(&[(1, Some(10)), (2, Some(5)), (1, Some(10))]), Some((15, 2)));
    assert_eq!(private_total(&[(1, Some(10)), (2, None)]), None);
    assert_eq!(private_total(&[]), None);
}

#[test]
fn separa_a_memoria_pelo_numero_de_janelas_auxiliares() {
    let mut diagnostics = Diagnostics::default();
    let sample = |bytes| Some(Sample { main: Some(1), webview: vec![(7, Some(bytes))] });
    diagnostics.sampled(sample(100));
    diagnostics.windows_open(1);
    diagnostics.window_opened(false, 300);
    diagnostics.sampled(sample(150));
    diagnostics.windows_open(5);
    diagnostics.window_opened(true, 200);
    diagnostics.window_failed();
    diagnostics.mark(serde_json::from_str("\"window-refused\"").unwrap(), 0);
    diagnostics.sampled(sample(400));
    diagnostics.sampled(None);
    diagnostics.windows_open(0);
    let windows = diagnostics.report(0).windows;
    assert_eq!((windows.detached, windows.restored, windows.failed, windows.open, windows.peak), (1, 1, 2, 0, 5));
    assert_eq!((windows.last_open_ms, windows.slowest_open_ms), (Some(200), Some(300)));
    assert_eq!(windows.memory.map(|usage| usage.map(|usage| usage.peak)), [Some(100), Some(150), None, Some(400)]);
}

#[test]
fn separa_as_recusas_do_atalho_sem_guardar_a_combinacao() {
    let mut diagnostics = Diagnostics::default();
    for refusal in [Refusal::Conflict, Refusal::Conflict, Refusal::Invalid, Refusal::Failed, Refusal::Stale] {
        diagnostics.shortcut_refused(refusal);
    }
    let audio = serde_json::to_value(diagnostics.report(0)).unwrap()["audio"].clone();
    assert_eq!(audio, serde_json::json!({ "conflicts": 2, "invalid": 1, "failed": 1 }));
}
