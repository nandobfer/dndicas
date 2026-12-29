use dndicas_desktop::update::{
    activity::Holds,
    diagnostics::{Failure, UpdateReport},
    persistence::{Attempt, Ending, Saved},
    Updates,
};
use semver::Version;

fn opened(installed: &str, saved: Saved) -> Updates {
    Updates::new(None, &Version::parse(installed).unwrap(), saved, 1)
}
fn pending() -> Saved {
    Saved { attempt: Some(Attempt { version: Version::parse("0.2.1").unwrap(), notes: "Novidades".into() }), ..Saved::default() }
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
