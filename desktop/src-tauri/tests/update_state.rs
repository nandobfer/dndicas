mod support;

use std::sync::Mutex;

use dndicas_desktop::{
    contracts::Refusal,
    update::{
        activity::{Hold, Holds},
        channel::Distribution,
        diagnostics::Failure,
        install::{leave, Answer, Leaving, Mode, Port, Question},
        manifest::{read, Release, Verdict},
        persistence::Saved,
        Command, Phase, Request, Updates,
    },
};
use support::{version, Signer, PACKAGE};

const HOUR: u64 = 60 * 60_000;

struct Lab {
    signer: Signer,
    distribution: Distribution,
    updates: Updates,
}

fn free() -> Holds {
    Holds::new()
}
fn lab(saved: Saved) -> Lab {
    let signer = Signer::new();
    let distribution = signer.distribution("estavel");
    Lab { updates: Updates::new(Some(distribution.clone()), &version("0.2.0"), saved, 1, 0), distribution, signer }
}
impl Lab {
    fn verdict(&self, text: &str) -> Result<Verdict, Failure> {
        read(self.signer.manifest(&self.distribution, text).to_string().as_bytes(), &self.distribution, &version("0.2.0"))
    }
    fn check(&mut self, now: u64, holds: &Holds) -> u64 {
        match self.updates.tick(now, holds) {
            Command::Check(attempt) => attempt,
            other => panic!("esperava verificar: {other:?}"),
        }
    }
    fn download(&mut self, now: u64, holds: &Holds) -> u64 {
        match self.updates.tick(now, holds) {
            Command::Download(attempt, _) => attempt,
            other => panic!("esperava baixar: {other:?}"),
        }
    }
    fn found(&mut self, text: &str, now: u64) {
        let attempt = self.check(now, &free());
        let verdict = self.verdict(text);
        self.updates.checked(attempt, verdict, now + 40, 1_000);
    }
    fn ready(mut self) -> Updates {
        self.found("0.2.1", 0);
        let attempt = self.download(50, &free());
        assert!(self.updates.downloaded(attempt, Ok(()), 90));
        self.updates
    }
    fn phase(&self, holds: &Holds) -> Phase {
        self.updates.status(Some(1), holds).phase
    }
}

#[test]
fn da_verificacao_ao_pacote_pronto() {
    let mut lab = lab(Saved::default());
    assert_eq!(lab.phase(&free()), Phase::Idle);
    let check = lab.check(0, &free());
    assert_eq!(lab.phase(&free()), Phase::Checking);
    assert_eq!(lab.updates.tick(1, &free()), Command::None, "uma verificação por vez");
    let verdict = lab.verdict("0.2.1");
    lab.updates.checked(check, verdict, 40, 1_000);
    assert_eq!(lab.phase(&free()), Phase::Available);
    let download = lab.download(50, &free());
    assert_eq!(lab.updates.tick(51, &free()), Command::None, "um download por vez");
    assert!(lab.updates.received(download, 10));
    let progress = lab.updates.status(None, &free()).progress.unwrap();
    assert_eq!((progress.received, progress.total), (10, PACKAGE.len() as u64));
    lab.updates.verifying(download);
    assert_eq!(lab.phase(&free()), Phase::Verifying);
    assert!(lab.updates.downloaded(download, Ok(()), 90));
    assert_eq!(lab.phase(&free()), Phase::Ready);
    assert_eq!(lab.updates.ready(), Some(&version("0.2.1")));
    let report = lab.updates.status(None, &free()).report;
    assert_eq!((report.checks, report.detected, report.downloads_started, report.downloads_completed), (1, 1, 1, 1));
    assert_eq!((report.check_ms, report.download_ms), (Some(40), Some(40)));
}

#[test]
fn sem_distribuicao_nada_acontece() {
    let mut updates = Updates::new(None, &version("0.2.0"), Saved::default(), 1, 0);
    assert_eq!(updates.tick(0, &free()), Command::None);
    assert_eq!(updates.check_now(0), Err(Refusal::Failed));
    assert_eq!(updates.status(None, &free()).phase, Phase::Unavailable);
}

#[test]
fn pedidos_simultaneos_se_juntam_e_resposta_atrasada_e_descartada() {
    let mut lab = lab(Saved::default());
    let attempt = lab.check(0, &free());
    assert_eq!(lab.updates.check_now(1), Ok(()));
    assert_eq!(lab.updates.tick(1, &free()), Command::None);
    let verdict = lab.verdict("0.2.1");
    lab.updates.checked(attempt + 7, verdict.clone(), 5, 1);
    assert_eq!(lab.phase(&free()), Phase::Checking);
    lab.updates.checked(attempt, verdict.clone(), 5, 1);
    lab.updates.checked(attempt, verdict, 6, 1);
    let report = lab.updates.status(None, &free()).report;
    assert_eq!((report.checks, report.detected, report.lost), (1, 1, 2));
}

#[test]
fn chamada_e_estado_desconhecido_adiam_o_download_mas_a_mesa_nao() {
    for hold in [Hold::Call, Hold::Unknown, Hold::Navigating, Hold::Metered, Hold::Offline] {
        let mut lab = lab(Saved::default());
        lab.found("0.2.1", 0);
        let holds = Holds::from([hold]);
        assert_eq!(lab.updates.tick(50, &holds), Command::None, "{hold:?}");
        assert_eq!(lab.updates.tick(51, &holds), Command::None);
        assert_eq!(lab.phase(&holds), Phase::DownloadHeld);
        assert_eq!(lab.updates.status(None, &holds).report.deferrals, 1, "conta só a transição");
        lab.download(60, &Holds::from([Hold::Table, Hold::Sheet]));
    }
}

#[test]
fn rede_limitada_baixa_quando_a_pessoa_pede() {
    let mut lab = lab(Saved::default());
    lab.found("0.2.1", 0);
    let metered = Holds::from([Hold::Metered]);
    assert_eq!(lab.updates.tick(50, &metered), Command::None);
    lab.updates.request(Request::Download).unwrap();
    lab.download(51, &metered);
}

#[test]
fn chamada_iniciada_interrompe_o_download_e_ele_recomeca_depois() {
    let mut lab = lab(Saved::default());
    lab.found("0.2.1", 0);
    let first = lab.download(50, &free());
    let call = Holds::from([Hold::Call]);
    assert_eq!(lab.updates.tick(60, &call), Command::None);
    assert!(!lab.updates.received(first, 1), "a transferência para");
    assert!(!lab.updates.downloaded(first, Ok(()), 70), "o fim atrasado não vale");
    assert_eq!(lab.phase(&call), Phase::DownloadHeld);
    let second = lab.download(80, &free());
    assert_ne!(first, second);
    let report = lab.updates.status(None, &free()).report;
    assert_eq!((report.downloads_started, report.downloads_completed, report.deferrals, report.lost), (2, 0, 1, 1));
}

#[test]
fn rede_que_vira_limitada_interrompe_o_download_sem_autorizacao() {
    for hold in [Hold::Metered, Hold::Offline] {
        let holds = Holds::from([hold]);
        let mut lab = lab(Saved::default());
        lab.found("0.2.1", 0);
        let first = lab.download(50, &free());
        assert_eq!(lab.updates.tick(60, &holds), Command::None);
        assert!(!lab.updates.downloading() && !lab.updates.received(first, 1), "{hold:?}");
        assert_eq!(lab.phase(&holds), Phase::DownloadHeld);
        assert_eq!(lab.updates.tick(61, &holds), Command::None);
        assert_eq!(lab.updates.status(None, &holds).report.deferrals, 1);
        // Com a escolha da pessoa, ele recomeça e segue na mesma rede.
        lab.updates.request(Request::Download).unwrap();
        let second = lab.download(70, &holds);
        assert_eq!(lab.updates.tick(80, &holds), Command::None);
        assert!(lab.updates.received(second, 1));
        // A autorização vale para a rede, não para a chamada.
        lab.updates.tick(90, &Holds::from([hold, Hold::Call]));
        assert!(!lab.updates.downloading());
    }
}

#[test]
fn navegar_nao_interrompe_o_download() {
    let mut lab = lab(Saved::default());
    lab.found("0.2.1", 0);
    let attempt = lab.download(50, &free());
    lab.updates.tick(60, &Holds::from([Hold::Navigating]));
    lab.updates.tick(61, &Holds::from([Hold::Unknown]));
    assert!(lab.updates.received(attempt, 1));
}

#[test]
fn verificacao_manual_vale_com_pacote_pronto_e_com_download_adiado() {
    let mut ready = Lab { updates: lab(Saved::default()).ready(), ..lab(Saved::default()) };
    ready.updates.check_now(1_000).unwrap();
    ready.check(1_000, &free());
    assert_eq!(ready.phase(&free()), Phase::Ready);

    let mut held = lab(Saved::default());
    held.found("0.2.1", 0);
    let metered = Holds::from([Hold::Metered]);
    held.updates.tick(50, &metered);
    held.updates.check_now(1_000).unwrap();
    held.check(1_000, &metered);
}

#[test]
fn rede_caida_tenta_de_novo_sozinha_e_na_volta() {
    let mut lab = lab(Saved::default());
    let attempt = lab.check(0, &free());
    lab.updates.checked(attempt, Err(Failure::Network), 10, 1);
    assert_eq!(lab.phase(&free()), Phase::Failed);
    assert_eq!(lab.updates.tick(20, &Holds::from([Hold::Offline])), Command::None);
    let attempt = lab.check(30, &free());
    let verdict = lab.verdict("0.2.1");
    lab.updates.checked(attempt, verdict, 40, 1);
    assert_eq!(lab.phase(&free()), Phase::Available);
}

#[test]
fn download_que_falha_nao_repete_sem_espera() {
    let mut lab = lab(Saved::default());
    lab.found("0.2.1", 0);
    let attempt = lab.download(50, &free());
    assert!(!lab.updates.downloaded(attempt, Err(Failure::Signature), 60));
    assert_eq!(lab.updates.ready(), None);
    assert_eq!(lab.updates.tick(61, &free()), Command::None);
    assert_eq!(lab.updates.status(None, &free()).failure, Some(Failure::Signature));
    lab.check(60 + 60_000, &free());
}

#[test]
fn transferencia_maior_que_o_anunciado_para() {
    let mut lab = lab(Saved::default());
    lab.found("0.2.1", 0);
    let attempt = lab.download(50, &free());
    assert!(lab.updates.received(attempt, PACKAGE.len() as u64));
    assert!(!lab.updates.received(attempt, 1));
}

#[test]
fn versao_mais_nova_ou_oferta_suspensa_descarta_o_pacote_pronto() {
    for (offer, expected) in [("0.2.2", Phase::Available), ("0.2.0", Phase::Current), ("0.1.0", Phase::Current)] {
        let mut lab = lab(Saved::default());
        lab.found("0.2.1", 0);
        let attempt = lab.download(50, &free());
        lab.updates.downloaded(attempt, Ok(()), 90);
        lab.found(offer, 7 * HOUR);
        assert_eq!(lab.updates.ready(), None, "{offer}");
        assert_eq!(lab.phase(&free()), expected, "{offer}");
    }
}

#[test]
fn nova_verificacao_com_erro_mantem_o_pacote_pronto() {
    let mut lab = lab(Saved::default());
    lab.found("0.2.1", 0);
    let attempt = lab.download(50, &free());
    lab.updates.downloaded(attempt, Ok(()), 90);
    let attempt = lab.check(7 * HOUR, &free());
    lab.updates.checked(attempt, Err(Failure::Unavailable), 7 * HOUR + 1, 1);
    assert_eq!((lab.phase(&free()), lab.updates.status(None, &free()).failure), (Phase::Ready, None));
}

// --- Saída ---

/// O que acontece em outra thread durante um passo da saída.
type Meanwhile<'a> = Box<dyn FnMut() + 'a>;

struct Fake<'a> {
    activity: Vec<Holds>,
    known: Holds,
    answers: Vec<Answer>,
    asked: Vec<Question>,
    saves: Vec<Saved>,
    writable: bool,
    freezable: bool,
    frozen: bool,
    froze: usize,
    installer: Result<(), Failure>,
    installed: Vec<Mode>,
    while_asking: Meanwhile<'a>,
    while_saving: Meanwhile<'a>,
    while_waiting: Meanwhile<'a>,
    told: u32,
    waited: u32,
    while_installing: Meanwhile<'a>,
}
impl Fake<'_> {
    fn new(activity: Vec<Holds>, answers: Vec<Answer>) -> Self {
        Self {
            activity,
            known: free(),
            answers,
            asked: vec![],
            saves: vec![],
            writable: true,
            freezable: true,
            frozen: false,
            froze: 0,
            installer: Ok(()),
            installed: vec![],
            while_asking: Box::new(|| {}),
            while_saving: Box::new(|| {}),
            while_waiting: Box::new(|| {}),
            told: 0,
            waited: 0,
            while_installing: Box::new(|| {}),
        }
    }
}
impl Port for Fake<'_> {
    fn activity(&mut self) -> Holds {
        self.activity.remove(0)
    }
    fn known(&mut self) -> Holds {
        self.known.clone()
    }
    fn ask(&mut self, question: Question, _: &Release) -> Answer {
        assert!(!self.frozen, "a janela parada não responde a perguntas");
        self.asked.push(question);
        (self.while_asking)();
        self.answers.remove(0)
    }
    fn freeze(&mut self, on: bool) -> bool {
        self.frozen = on;
        self.froze += usize::from(on);
        self.freezable
    }
    fn waiting(&mut self) {
        self.told += 1;
    }
    fn pause(&mut self) {
        assert!(!self.frozen, "a janela só para depois da espera");
        self.waited += 1;
        (self.while_waiting)();
    }
    fn clock(&mut self) -> u64 {
        5_000
    }
    fn save(&mut self, latest: &dyn Fn() -> Saved) -> bool {
        self.saves.push(latest());
        (self.while_saving)();
        self.writable
    }
    fn install(&mut self, _: &Release, mode: Mode, started: u64) -> Result<(), Failure> {
        assert_eq!(self.saves.last().unwrap().attempt.as_ref().unwrap().started, Some(started));
        (self.while_installing)();
        assert!(self.frozen, "o instalador só abre com a janela parada");
        self.installed.push(mode);
        self.installer
    }
}

/// O canal passa a oferecer `offer` enquanto a saída está em andamento.
fn withdrawing(saved: Saved, offer: &str) -> (Updates, impl FnOnce(&Mutex<Updates>)) {
    let mut lab = lab(saved);
    lab.found("0.2.1", 0);
    let attempt = lab.download(50, &free());
    lab.updates.downloaded(attempt, Ok(()), 90);
    let check = lab.check(7 * HOUR, &free());
    let verdict = lab.verdict(offer);
    (lab.updates, move |updates| updates.lock().unwrap().checked(check, verdict, 7 * HOUR + 1, 1))
}

#[test]
fn instala_depois_de_conferir_perguntar_e_conferir_de_novo() {
    let updates = Mutex::new(lab(Saved::default()).ready());
    let mut port = Fake::new(vec![free(), free()], vec![Answer::Proceed]);
    assert_eq!(leave(&updates, Mode::Now, &mut port), Ok(Leaving::Handed));
    assert_eq!((port.asked, port.installed), (vec![Question::Install(Mode::Now)], vec![Mode::Now]));
    let attempt = port.saves[0].attempt.as_ref().unwrap();
    assert_eq!((&attempt.version, attempt.started), (&version("0.2.1"), Some(5_000)));
    assert!(port.frozen, "a janela continua parada até o processo terminar");
    // O segundo clique chega com o instalador já chamado.
    assert_eq!(leave(&updates, Mode::Now, &mut Fake::new(vec![], vec![])), Err(Refusal::Stale));
}

#[test]
fn atividade_em_andamento_ou_iniciada_na_confirmacao_impede() {
    let busy = Holds::from([Hold::Call]);
    for (activity, answers, asked) in [
        (vec![busy.clone()], vec![], vec![]),
        (vec![free(), busy.clone()], vec![Answer::Proceed], vec![Question::Install(Mode::Now)]),
        (vec![Holds::from([Hold::Unknown])], vec![], vec![]),
    ] {
        let updates = Mutex::new(lab(Saved::default()).ready());
        let mut port = Fake::new(activity, answers);
        assert_eq!(leave(&updates, Mode::Now, &mut port), Ok(Leaving::Stay));
        assert!(port.installed.is_empty() && port.saves.is_empty());
        assert_eq!(port.asked, asked);
        let status = updates.lock().unwrap().status(None, &busy);
        assert_eq!((status.phase, status.report.deferrals), (Phase::InstallHeld, 1));
    }
}

#[test]
fn atividade_depois_da_resposta_final_ainda_impede_e_solta_a_janela() {
    for (mode, answers, leaving) in [
        (Mode::Now, vec![Answer::Proceed], Leaving::Stay),
        (Mode::OnExit, vec![Answer::Proceed, Answer::LeaveWithoutUpdating], Leaving::WithoutUpdating),
    ] {
        let mut updates = lab(Saved::default()).ready();
        if mode == Mode::OnExit {
            updates.request(Request::InstallOnExit).unwrap();
        }
        let updates = Mutex::new(updates);
        let mut port = Fake::new(vec![free(), free()], answers);
        port.known = Holds::from([Hold::Call]);
        assert_eq!(leave(&updates, mode, &mut port), Ok(leaving));
        assert!(port.installed.is_empty() && !port.frozen);
        assert_eq!(port.froze, 1);
        let last = port.saves.last().unwrap();
        assert_eq!((&last.attempt, last.scheduled), (&None, mode == Mode::OnExit), "a tentativa sai do disco e a intenção volta");
        let status = updates.lock().unwrap().status(None, &free());
        assert_eq!((status.report.installs_requested, status.report.deferrals), (0, 1));
    }
}

#[test]
fn sem_conseguir_parar_a_janela_nao_instala() {
    let updates = Mutex::new(lab(Saved::default()).ready());
    let mut port = Fake::new(vec![free(), free()], vec![Answer::Proceed]);
    port.freezable = false;
    assert_eq!(leave(&updates, Mode::Now, &mut port), Ok(Leaving::Stay));
    assert!(port.installed.is_empty() && port.saves.is_empty() && !port.frozen);
}

#[test]
fn oferta_retirada_ou_trocada_durante_a_saida_nao_e_instalada() {
    for offer in ["0.2.0", "0.2.2"] {
        for (mode, leaving) in [(Mode::Now, Leaving::Stay), (Mode::OnExit, Leaving::WithoutUpdating)] {
            for asking in [true, false] {
                let (updates, withdraw) = withdrawing(Saved::default(), offer);
                let updates = Mutex::new(updates);
                let mut withdraw = Some(withdraw);
                let mut port = Fake::new(vec![free(), free()], vec![Answer::Proceed]);
                let meanwhile: Meanwhile = Box::new(|| {
                    if let Some(withdraw) = withdraw.take() {
                        withdraw(&updates);
                    }
                });
                if asking {
                    port.while_asking = meanwhile;
                } else {
                    port.while_waiting = meanwhile;
                }
                assert_eq!(leave(&updates, mode, &mut port), Ok(leaving), "{offer} {mode:?} {asking}");
                assert!(port.installed.is_empty() && !port.frozen);
                assert!(port.saves.is_empty());
                assert_eq!(updates.lock().unwrap().ready(), None);
            }
        }
    }
}

/// Entre a última conferência e o instalador não pode haver verificação em curso nem começar outra.
#[test]
fn nada_retira_a_oferta_depois_da_ultima_conferencia() {
    let mut lab = lab(Saved::default());
    let offer = lab.verdict("0.2.1");
    let first = lab.check(0, &free());
    lab.updates.checked(first, offer.clone(), 40, 1);
    let attempt = lab.download(50, &free());
    lab.updates.downloaded(attempt, Ok(()), 90);
    let check = lab.check(7 * HOUR, &free());
    let updates = Mutex::new(lab.updates);
    let mut offer = Some(offer);
    let mut port = Fake::new(vec![free(), free()], vec![Answer::Proceed]);
    port.while_waiting = Box::new(|| {
        if let Some(offer) = offer.take() {
            updates.lock().unwrap().checked(check, offer, 7 * HOUR + 1, 1);
        }
    });
    port.while_installing = Box::new(|| {
        let mut updates = updates.lock().unwrap();
        updates.check_now(30 * HOUR).unwrap();
        assert_eq!(updates.tick(30 * HOUR, &free()), Command::None);
        assert_eq!(updates.ready(), Some(&version("0.2.1")));
    });
    assert_eq!(leave(&updates, Mode::Now, &mut port), Ok(Leaving::Handed));
    assert_eq!((port.told, port.waited, port.installed.len()), (1, 1, 1));
}

#[test]
fn verificacao_que_nao_termina_impede_sem_parar_a_janela() {
    let (updates, _) = withdrawing(Saved::default(), "0.2.0");
    let updates = Mutex::new(updates);
    let mut port = Fake::new(vec![free()], vec![Answer::Proceed]);
    assert_eq!(leave(&updates, Mode::Now, &mut port), Ok(Leaving::Stay));
    assert!(port.installed.is_empty() && port.saves.is_empty() && port.froze == 0);
    assert_eq!(updates.lock().unwrap().status(None, &free()).failure, Some(Failure::Timeout));
}

#[test]
fn cancelar_durante_a_espera_nao_instala_quando_a_verificacao_termina() {
    for mode in [Mode::Now, Mode::OnExit] {
        for closing in [false, true] {
            let mut lab = lab(Saved::default());
            let offer = lab.verdict("0.2.1");
            let first = lab.check(0, &free());
            lab.updates.checked(first, offer.clone(), 40, 1);
            let attempt = lab.download(50, &free());
            lab.updates.downloaded(attempt, Ok(()), 90);
            lab.updates.request(Request::InstallOnExit).unwrap();
            let check = lab.check(7 * HOUR, &free());
            assert!(!lab.updates.cancel_waiting(), "sem espera, fechar segue o caminho normal");
            let updates = Mutex::new(lab.updates);
            let mut port = Fake::new(vec![free()], vec![Answer::Proceed]);
            port.while_waiting = Box::new(|| {
                let mut updates = updates.lock().unwrap();
                let status = updates.status(Some(7), &free());
                assert_eq!(status.phase, Phase::Installing);
                let exit = status.awaiting_check.unwrap();
                // O mesmo formato que `tests/backend/desktop/update-contract.test.ts` lê com o contrato anterior.
                let fixture: serde_json::Value = serde_json::from_str(include_str!("fixtures/awaiting-check.json")).unwrap();
                let keys = |value: &serde_json::Value| value.as_object().unwrap().keys().cloned().collect::<Vec<_>>();
                let sent = serde_json::to_value(&status).unwrap();
                assert_eq!(
                    (keys(&sent), &sent["phase"], keys(&sent["report"])),
                    (keys(&fixture), &fixture["phase"], keys(&fixture["report"]))
                );
                if closing {
                    assert!(updates.cancel_waiting());
                } else {
                    assert_eq!(updates.cancel_exit(exit + 1), Err(Refusal::Stale));
                    assert_eq!(updates.cancel_exit(exit), Ok(()));
                }
            });
            assert_eq!(leave(&updates, mode, &mut port), Ok(Leaving::Stay));
            assert!(port.installed.is_empty() && port.saves.is_empty() && port.froze == 0);
            assert_eq!((port.told, port.waited), (1, 1));
            drop(port);

            updates.lock().unwrap().checked(check, offer, 7 * HOUR + 1, 1);
            let status = updates.lock().unwrap().status(None, &free());
            assert_eq!((status.phase, status.failure, status.report.installs_requested), (Phase::Scheduled, None, 0));
            // Desistir vale só para aquela saída.
            let mut again = Fake::new(vec![free(), free()], vec![Answer::Proceed]);
            assert_eq!(leave(&updates, mode, &mut again), Ok(Leaving::Handed));
        }
    }
}

#[test]
fn cancelar_ate_a_entrega_desfaz_a_tentativa() {
    let mut ready = lab(Saved::default()).ready();
    ready.request(Request::InstallOnExit).unwrap();
    let updates = Mutex::new(ready);
    let mut port = Fake::new(vec![free(), free()], vec![Answer::Proceed]);
    port.while_saving = Box::new(|| {
        let mut updates = updates.lock().unwrap();
        let _ = (0..100).find(|exit| updates.cancel_exit(*exit).is_ok());
    });
    assert_eq!(leave(&updates, Mode::OnExit, &mut port), Ok(Leaving::Stay));
    assert!(port.installed.is_empty() && !port.frozen);
    let last = port.saves.last().unwrap();
    assert_eq!((&last.attempt, last.scheduled), (&None, true));
}

/// A central ainda mostra a espera de uma saída que o aplicativo já encerrou.
#[test]
fn cancelar_uma_saida_ja_encerrada_preserva_o_agendamento() {
    let mut lab = lab(Saved::default());
    let offer = lab.verdict("0.2.1");
    let first = lab.check(0, &free());
    lab.updates.checked(first, offer.clone(), 40, 1);
    let attempt = lab.download(50, &free());
    lab.updates.downloaded(attempt, Ok(()), 90);
    lab.updates.request(Request::InstallOnExit).unwrap();
    let check = lab.check(7 * HOUR, &free());
    let updates = Mutex::new(lab.updates);
    let mut shown = None;
    let mut port = Fake::new(vec![free(), Holds::from([Hold::Call])], vec![Answer::Proceed]);
    port.while_waiting = Box::new(|| {
        let mut updates = updates.lock().unwrap();
        shown = updates.status(None, &free()).awaiting_check;
        updates.checked(check, offer.clone(), 7 * HOUR + 1, 1);
    });
    assert_eq!(leave(&updates, Mode::Now, &mut port), Ok(Leaving::Stay));
    drop(port);
    let exit = shown.unwrap();
    assert_eq!(updates.lock().unwrap().cancel_exit(exit), Err(Refusal::Stale));
    let status = updates.lock().unwrap().status(None, &free());
    assert_eq!((status.phase, status.awaiting_check), (Phase::Scheduled, None));

    // Nem alcança a saída seguinte.
    let mut next = Fake::new(vec![free(), free()], vec![Answer::Proceed]);
    next.while_asking = Box::new(|| assert_eq!(updates.lock().unwrap().cancel_exit(exit), Err(Refusal::Stale)));
    assert_eq!(leave(&updates, Mode::Now, &mut next), Ok(Leaving::Handed));
}

#[test]
fn tirar_o_agendamento_durante_a_saida_vale_mesmo_com_a_tentativa_registrada() {
    for (mode, ending) in [(Mode::OnExit, Leaving::Stay), (Mode::Now, Leaving::Handed)] {
        let mut ready = lab(Saved::default()).ready();
        ready.request(Request::InstallOnExit).unwrap();
        let updates = Mutex::new(ready);
        let mut port = Fake::new(vec![free(), free()], vec![Answer::Proceed]);
        port.while_saving = Box::new(|| updates.lock().unwrap().cancel_schedule().unwrap());
        assert_eq!(leave(&updates, mode, &mut port), Ok(ending));
        drop(port);
        assert!(!updates.lock().unwrap().saved().scheduled);
    }
}

/// Cancelar depois da última conferência não pode responder que deu certo: o instalador já vai abrir.
#[test]
fn cancelar_depois_da_entrega_e_recusado() {
    for (mode, installer) in [Mode::Now, Mode::OnExit].into_iter().flat_map(|mode| [(mode, Ok(())), (mode, Err(Failure::Installer))]) {
        let updates = Mutex::new(lab(Saved::default()).ready());
        let mut port = Fake::new(vec![free(), free()], vec![Answer::Proceed]);
        port.installer = installer;
        port.while_installing = Box::new(|| {
            let mut updates = updates.lock().unwrap();
            assert!((0..100).all(|exit| updates.cancel_exit(exit) == Err(Refusal::Stale)));
            assert_eq!(updates.cancel_schedule().is_err(), mode == Mode::OnExit);
        });
        let ending = if installer.is_ok() { Leaving::Handed } else { Leaving::Stay };
        assert_eq!(leave(&updates, mode, &mut port), Ok(ending));
        assert_eq!(port.installed, [mode]);
        drop(port);
        if installer.is_err() {
            // O instalador não abriu: a saída seguinte volta a poder ser cancelada.
            let mut next = Fake::new(vec![free()], vec![Answer::Proceed]);
            next.while_asking = Box::new(|| {
                let mut updates = updates.lock().unwrap();
                assert!((0..100).any(|exit| updates.cancel_exit(exit).is_ok()));
            });
            assert_eq!(leave(&updates, mode, &mut next), Ok(Leaving::Stay));
            assert!(next.installed.is_empty());
        }
    }
}

#[test]
fn outro_pedido_so_comeca_depois_de_desfeita_a_tentativa_anterior() {
    for fails in [false, true] {
        let updates = Mutex::new(lab(Saved::default()).ready());
        let mut refused = 0;
        let mut port = Fake::new(vec![free(), free()], vec![Answer::Proceed, Answer::Stay]);
        if fails {
            port.installer = Err(Failure::Installer);
        } else {
            port.known = Holds::from([Hold::Call]);
        }
        port.while_saving = Box::new(|| {
            assert_eq!(leave(&updates, Mode::Now, &mut Fake::new(vec![], vec![])), Err(Refusal::Stale));
            refused += 1;
        });
        assert_eq!(leave(&updates, Mode::OnExit, &mut port), Ok(Leaving::Stay));
        drop(port);
        assert_eq!(refused, 2, "no registro e no desfazimento");
        let mut next = Fake::new(vec![free(), free()], vec![Answer::Proceed]);
        assert_eq!(leave(&updates, Mode::Now, &mut next), Ok(Leaving::Handed));
    }
}

#[test]
fn cancelar_mantem_o_pacote() {
    let updates = Mutex::new(lab(Saved::default()).ready());
    let mut port = Fake::new(vec![free()], vec![Answer::Stay]);
    assert_eq!(leave(&updates, Mode::Now, &mut port), Ok(Leaving::Stay));
    assert_eq!(updates.lock().unwrap().status(None, &free()).phase, Phase::Ready);
}

#[test]
fn ao_sair_com_atividade_a_pessoa_escolhe_e_nada_e_instalado() {
    for (answer, leaving) in [(Answer::Stay, Leaving::Stay), (Answer::LeaveWithoutUpdating, Leaving::WithoutUpdating)] {
        let mut updates = lab(Saved::default()).ready();
        assert!(!updates.intercepts_exit());
        updates.request(Request::InstallOnExit).unwrap();
        assert!(updates.intercepts_exit());
        let updates = Mutex::new(updates);
        let mut port = Fake::new(vec![Holds::from([Hold::Map])], vec![answer]);
        assert_eq!(leave(&updates, Mode::OnExit, &mut port), Ok(leaving));
        assert_eq!((port.asked, port.installed.len()), (vec![Question::Busy], 0));
        assert!(updates.lock().unwrap().saved().scheduled, "a intenção continua");
    }
}

#[test]
fn intencao_pode_ser_cancelada_e_so_existe_com_uma_versao() {
    let mut empty = lab(Saved::default());
    assert_eq!(empty.updates.request(Request::InstallOnExit), Err(Refusal::Stale));
    let mut updates = lab(Saved::default()).ready();
    updates.request(Request::InstallOnExit).unwrap();
    assert_eq!(updates.status(None, &free()).phase, Phase::Scheduled);
    updates.cancel_schedule().unwrap();
    assert!(!updates.intercepts_exit());
}

#[test]
fn sem_conseguir_registrar_a_tentativa_nao_instala() {
    let updates = Mutex::new(lab(Saved::default()).ready());
    let mut port = Fake::new(vec![free(), free()], vec![Answer::Proceed]);
    port.writable = false;
    assert_eq!(leave(&updates, Mode::Now, &mut port), Ok(Leaving::Stay));
    assert!(port.installed.is_empty());
    assert_eq!(updates.lock().unwrap().status(None, &free()).failure, Some(Failure::Storage));
}

#[test]
fn instalador_que_nao_abre_apaga_a_tentativa_e_permite_repetir() {
    let updates = Mutex::new(lab(Saved::default()).ready());
    let mut port = Fake::new(vec![free(), free()], vec![Answer::Proceed]);
    port.installer = Err(Failure::Installer);
    assert_eq!(leave(&updates, Mode::Now, &mut port), Ok(Leaving::Stay));
    assert_eq!(port.saves.last().unwrap().attempt, None);
    assert!(!port.frozen);
    assert_eq!(updates.lock().unwrap().status(None, &free()).failure, Some(Failure::Installer));
    let mut again = Fake::new(vec![free(), free()], vec![Answer::Proceed]);
    assert_eq!(leave(&updates, Mode::Now, &mut again), Ok(Leaving::Handed));
}
