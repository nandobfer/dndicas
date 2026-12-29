use dndicas_desktop::update::{
    activity::Holds,
    diagnostics::{Failure, UpdateReport},
    persistence::{Attempt, Ending, Saved},
    Updates, MEASURE_MS,
};
use semver::Version;

const STARTED: u64 = 1_767_000_000_000;
const OPENED: u64 = STARTED + 100_000;

fn opened(installed: &str, saved: Saved) -> Updates {
    opened_with(installed, saved, &mark(STARTED, STARTED + 95_000))
}
fn opened_with(installed: &str, saved: Saved, mark: &str) -> Updates {
    let mut updates = Updates::new(None, &Version::parse(installed).unwrap(), saved, 1, OPENED);
    updates.measure(mark, OPENED);
    updates
}
/// Como `installer.nsh` grava.
fn mark(started: u64, finished: u64) -> String {
    format!("{started} {}", (finished + 11_644_473_600_000) * 10_000)
}
fn pending() -> Saved {
    Saved {
        attempt: Some(Attempt { version: Version::parse("0.2.1").unwrap(), notes: "Novidades".into(), started: Some(STARTED) }),
        ..Saved::default()
    }
}

#[test]
fn a_instalacao_so_conta_como_confirmada_na_abertura_seguinte_e_uma_vez() {
    let mut first = opened("0.2.1", pending());
    let status = first.status(None, &Holds::new());
    assert_eq!((status.report.installs_requested, status.report.installs_confirmed), (1, 1));
    assert_eq!(status.outcome.unwrap().ending, Ending::Confirmed);

    // Fechou antes de ver o aviso: ele volta, a contagem não.
    let second = opened("0.2.1", first.saved().clone()).status(None, &Holds::new());
    assert!(second.outcome.is_some());
    assert_eq!(second.report, UpdateReport::default());

    first.acknowledge();
    assert_eq!(opened("0.2.1", first.saved().clone()).status(None, &Holds::new()).outcome, None);
}

#[test]
fn a_duracao_vai_do_aceite_ao_fim_do_instalador() {
    let measured = |updates: Updates| updates.status(None, &Holds::new()).report.install_ms;
    let first = opened("0.2.1", pending());
    let saved = first.saved().clone();
    assert_eq!(measured(first), Some(95_000));
    assert_eq!(measured(opened("0.2.1", saved)), None, "não se repete na abertura seguinte");
    assert_eq!(measured(opened("0.2.0", pending())), None, "não concluída");
    for (mark, reason) in [
        (mark(STARTED, STARTED - 1), "relógio acertado para trás"),
        (mark(STARTED - 1, STARTED + 1), "marca de outra tentativa"),
        (String::new(), "sem marca"),
        (format!("{STARTED} x"), "marca ilegível"),
        (format!("{STARTED} 1"), "término antes de 1970"),
    ] {
        assert_eq!(measured(opened_with("0.2.1", pending(), &mark)), None, "{reason}");
    }
}

/// O executável novo já abre antes de o instalador gravar a marca.
#[test]
fn marca_que_chega_depois_da_confirmacao_ainda_e_medida_uma_vez() {
    let finished = mark(STARTED, STARTED + 95_000);
    let report = |updates: &Updates| updates.status(None, &Holds::new()).report;

    let mut same = opened_with("0.2.1", pending(), "");
    assert!(same.measuring());
    assert_eq!((report(&same).installs_confirmed, report(&same).install_ms), (1, None));
    let saved = same.saved().clone();
    assert!(!same.measure("", OPENED + 1));
    assert!(same.measure(&finished, OPENED + 2));
    assert!(!same.measure(&finished, OPENED + 3));
    assert_eq!((report(&same).installs_confirmed, report(&same).install_ms, report(&same).lost), (1, Some(95_000), 0));

    // Fechou antes de a marca chegar: a abertura seguinte mede, sem confirmar de novo.
    let next = opened_with("0.2.1", saved, &finished);
    assert_eq!((report(&next).installs_confirmed, report(&next).install_ms), (0, Some(95_000)));
    assert_eq!(report(&opened_with("0.2.1", next.saved().clone(), &finished)), UpdateReport::default());
}

#[test]
fn marca_que_nunca_chega_e_abandonada_no_prazo() {
    let mut updates = opened_with("0.2.1", pending(), "");
    assert!(!updates.measure("", OPENED + MEASURE_MS - 1));
    assert!(updates.measure("", OPENED + MEASURE_MS));
    let report = updates.status(None, &Holds::new()).report;
    assert_eq!((report.install_ms, report.lost, report.installs_confirmed), (None, 1, 1));
    assert!(!updates.measuring() && updates.saved().measure.is_none());
    // Marca presente vale mesmo se a abertura seguinte demorou mais que o prazo.
    let mut late = opened_with("0.2.1", pending(), "");
    assert!(late.measure(&mark(STARTED, STARTED + 95_000), OPENED + 2 * MEASURE_MS));
    assert_eq!(late.status(None, &Holds::new()).report.install_ms, Some(95_000));
}

#[test]
fn reabrir_na_versao_anterior_e_uma_falha_sem_confirmacao() {
    let status = opened("0.2.0", pending()).status(None, &Holds::new());
    assert_eq!(status.outcome.unwrap().ending, Ending::NotCompleted);
    assert_eq!((status.report.installs_confirmed, status.report.failures.unconfirmed), (0, 1));
}

#[test]
fn cada_falha_tem_a_propria_contagem_e_o_limite_nao_derruba_nada() {
    let mut report = UpdateReport::default();
    let all = [
        Failure::Network,
        Failure::Timeout,
        Failure::Unavailable,
        Failure::Manifest,
        Failure::Signature,
        Failure::Incompatible,
        Failure::Regression,
        Failure::Storage,
        Failure::Installer,
        Failure::Unconfirmed,
    ];
    all.into_iter().for_each(|failure| report.failed(failure));
    let counts = serde_json::to_value(report.failures).unwrap();
    assert_eq!(counts.as_object().unwrap().len(), all.len());
    assert!(counts.as_object().unwrap().values().all(|count| count == 1));
    report.failures.network = u32::MAX;
    report.failed(Failure::Network);
    assert_eq!(report.failures.network, u32::MAX);
}
