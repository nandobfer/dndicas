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
    Lab { updates: Updates::new(Some(distribution.clone()), &version("0.2.0"), saved, 1), distribution, signer }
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
    let mut updates = Updates::new(None, &version("0.2.0"), Saved::default(), 1);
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

struct Fake {
    activity: Vec<Holds>,
    answers: Vec<Answer>,
    asked: Vec<Question>,
    saves: Vec<Saved>,
    writable: bool,
    installer: Result<(), Failure>,
    installed: Vec<Mode>,
}
impl Fake {
    fn new(activity: Vec<Holds>, answers: Vec<Answer>) -> Self {
        Self { activity, answers, asked: vec![], saves: vec![], writable: true, installer: Ok(()), installed: vec![] }
    }
}
impl Port for Fake {
    fn activity(&mut self) -> Holds {
        self.activity.remove(0)
    }
    fn ask(&mut self, question: Question, _: &Release) -> Answer {
        self.asked.push(question);
        self.answers.remove(0)
    }
    fn save(&mut self, saved: &Saved) -> bool {
        self.saves.push(saved.clone());
        self.writable
    }
    fn install(&mut self, _: &Release, mode: Mode) -> Result<(), Failure> {
        self.installed.push(mode);
        self.installer
    }
}

#[test]
fn instala_depois_de_conferir_perguntar_e_conferir_de_novo() {
    let updates = Mutex::new(lab(Saved::default()).ready());
    let mut port = Fake::new(vec![free(), free()], vec![Answer::Proceed]);
    assert_eq!(leave(&updates, Mode::Now, &mut port), Ok(Leaving::Handed));
    assert_eq!((port.asked, port.installed), (vec![Question::Install(Mode::Now)], vec![Mode::Now]));
    assert_eq!(port.saves[0].attempt.as_ref().unwrap().version, version("0.2.1"));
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
    updates.cancel_schedule();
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
    assert_eq!(updates.lock().unwrap().status(None, &free()).failure, Some(Failure::Installer));
    let mut again = Fake::new(vec![free(), free()], vec![Answer::Proceed]);
    assert_eq!(leave(&updates, Mode::Now, &mut again), Ok(Leaving::Handed));
}
