//! Ciclo de uma atualização: verificar, baixar, conferir, esperar a hora e confirmar depois. Sem Tauri nem Windows: quem executa os
//! [`Command`] é `platform/updater.rs`, e uma resposta só vale se for da tentativa atual.

pub mod activity;
pub mod channel;
pub mod diagnostics;
pub mod install;
pub mod manifest;
pub mod persistence;
pub mod schedule;

use semver::Version;
use serde::{Deserialize, Serialize};

use crate::contracts::Refusal;
use activity::{download_holds, exit_holds, Hold, Holds};
use channel::Distribution;
use diagnostics::{Failure, UpdateReport};
use install::Mode;
use manifest::{Release, Verdict};
use persistence::{installed_in, Attempt, Ending, Measure, Outcome, Saved};
use schedule::Schedule;

/// Prazo para a marca do instalador aparecer depois da confirmação.
pub const MEASURE_MS: u64 = 60 * 60_000;

#[derive(Debug, Clone, PartialEq)]
pub enum Command {
    None,
    Check(u64),
    Download(u64, Box<Release>),
}

/// O que a página pode pedir. Nenhum pedido leva endereço, versão ou arquivo.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Request {
    InstallNow,
    InstallOnExit,
    /// Baixar mesmo em rede limitada.
    Download,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Phase {
    Unavailable,
    Idle,
    Checking,
    Current,
    Available,
    DownloadHeld,
    Downloading,
    Verifying,
    Ready,
    InstallHeld,
    Scheduled,
    Installing,
    Failed,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ReleaseInfo {
    pub version: String,
    pub published: String,
    pub notes: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Progress {
    pub received: u64,
    pub total: u64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    /// Número da página, exigido ao informar atividades. Nulo durante uma navegação.
    pub page: Option<u64>,
    pub phase: Phase,
    /// Saída aceita que ainda espera uma verificação, pelo número que [`Updates::cancel_exit`] pede.
    /// Fica fora de `phase` porque um site anterior recusa a resposta inteira se vier uma fase que ele não conhece.
    pub awaiting_check: Option<u64>,
    pub release: Option<ReleaseInfo>,
    pub progress: Option<Progress>,
    pub holds: Holds,
    /// Última resposta válida, em milissegundos desde 1970.
    pub checked_at: Option<u64>,
    pub failure: Option<Failure>,
    pub outcome: Option<Outcome>,
    pub report: UpdateReport,
}

#[derive(Debug, Clone, Copy)]
struct Transfer {
    attempt: u64,
    since: u64,
    received: u64,
    verifying: bool,
}

#[derive(Debug)]
pub struct Updates {
    distribution: Option<Distribution>,
    schedule: Schedule,
    attempts: u64,
    checking: Option<(u64, u64)>,
    transfer: Option<Transfer>,
    release: Option<Release>,
    ready: bool,
    installing: bool,
    /// A saída espera a verificação em curso.
    awaiting: bool,
    /// Número e modo da última saída, e se havia a intenção de atualizar ao sair quando ela começou.
    exit: u64,
    leaving: Option<Mode>,
    intent: bool,
    /// Entregue ao instalador: daqui em diante a saída não pode mais ser cancelada.
    handed: bool,
    /// A pessoa desistiu da saída em andamento.
    cancelled: bool,
    insisted: bool,
    held: bool,
    current: bool,
    checked_at: Option<u64>,
    failure: Option<Failure>,
    saved: Saved,
    report: UpdateReport,
}

impl Updates {
    pub fn new(distribution: Option<Distribution>, installed: &Version, mut saved: Saved, seed: u64, wall: u64) -> Self {
        let mut report = UpdateReport::default();
        let started = saved.attempt.as_ref().and_then(|attempt| attempt.started);
        if let Some(ending) = saved.resolve(installed) {
            // O processo que pediu a instalação terminou com ela: a contagem é feita aqui.
            report.installs_requested = 1;
            match ending {
                Ending::Confirmed => {
                    report.installs_confirmed = 1;
                    saved.measure = started.map(|started| Measure { started, until: wall.saturating_add(MEASURE_MS) });
                }
                Ending::NotCompleted => report.failed(Failure::Unconfirmed),
            }
        }
        Self {
            distribution,
            schedule: Schedule::new(seed),
            attempts: 0,
            checking: None,
            transfer: None,
            release: None,
            ready: false,
            installing: false,
            awaiting: false,
            exit: 0,
            leaving: None,
            intent: false,
            handed: false,
            cancelled: false,
            insisted: false,
            held: false,
            current: false,
            checked_at: None,
            failure: None,
            saved,
            report,
        }
    }

    pub fn distribution(&self) -> Option<&Distribution> {
        self.distribution.as_ref()
    }

    /// O que precisa sobreviver ao fim do processo.
    pub fn saved(&self) -> &Saved {
        &self.saved
    }

    /// Falta a duração de uma instalação já confirmada.
    pub fn measuring(&self) -> bool {
        self.saved.measure.is_some()
    }

    /// `mark`: o que o último instalador deixou ao terminar, ou vazio. `true` quando a espera acabou, com ou sem medida.
    pub fn measure(&mut self, mark: &str, wall: u64) -> bool {
        let Some(Measure { started, until }) = self.saved.measure else { return false };
        let took = installed_in(mark, started);
        if took.is_none() && wall < until {
            return false;
        }
        self.saved.measure = None;
        self.report.install_ms = took;
        self.report.lost += u32::from(took.is_none());
        true
    }

    /// Versão do pacote conferido e à disposição do instalador.
    pub fn ready(&self) -> Option<&Version> {
        self.release.as_ref().filter(|_| self.ready).map(|release| &release.version)
    }

    /// Fechar a janela agora deve passar pela instalação.
    pub fn intercepts_exit(&self) -> bool {
        self.installing || (self.ready && self.saved.scheduled)
    }

    fn next(&mut self) -> u64 {
        self.attempts += 1;
        self.attempts
    }

    pub fn tick(&mut self, now: u64, holds: &Holds) -> Command {
        if self.distribution.is_none() || self.installing {
            return Command::None;
        }
        self.schedule.network(!holds.contains(&Hold::Offline), now);
        // Uma navegação ou a falta de notícias da página só impedem começar.
        let interrupted = |hold: &Hold| !matches!(hold, Hold::Unknown | Hold::Navigating);
        if self.transfer.is_some() && download_holds(holds, self.insisted).iter().any(interrupted) {
            self.transfer = None;
            self.held = true;
            self.report.deferrals += 1;
        }
        let waiting = self.transfer.is_none() && !self.ready && self.failure.is_none();
        if let Some(release) = self.release.clone().filter(|_| waiting) {
            let held = !download_holds(holds, self.insisted).is_empty();
            if held && !self.held {
                self.report.deferrals += 1;
            }
            self.held = held;
            if !held {
                let attempt = self.next();
                self.transfer = Some(Transfer { attempt, since: now, received: 0, verifying: false });
                self.report.downloads_started += 1;
                return Command::Download(attempt, Box::new(release));
            }
        }
        if self.checking.is_none() && self.transfer.is_none() && self.schedule.due(now) {
            let attempt = self.next();
            self.checking = Some((attempt, now));
            self.report.checks += 1;
            return Command::Check(attempt);
        }
        Command::None
    }

    /// Verificação pedida pela pessoa. Junta-se à que estiver em andamento.
    pub fn check_now(&mut self, now: u64) -> Result<(), Refusal> {
        if self.distribution.is_none() {
            return Err(Refusal::Failed);
        }
        if self.checking.is_some() || self.transfer.is_some() || self.installing {
            return Ok(());
        }
        self.schedule.manual(now).then_some(()).ok_or(Refusal::TooMany)
    }

    /// A saída aceita ainda precisa esperar a verificação em curso.
    fn awaits_check(&mut self) -> bool {
        self.awaiting = self.checking.is_some() && !self.cancelled;
        self.awaiting
    }

    pub fn checked(&mut self, attempt: u64, result: Result<Verdict, Failure>, now: u64, wall: u64) {
        let Some((_, since)) = self.checking.filter(|(current, _)| *current == attempt) else {
            self.report.lost += 1;
            return;
        };
        self.checking = None;
        let verdict = match result {
            Ok(verdict) => verdict,
            Err(failure) => {
                self.schedule.failed(now);
                self.report.failed(failure);
                // Um pacote pronto continua valendo.
                self.failure = Some(failure).filter(|_| !self.ready);
                return;
            }
        };
        self.report.check_ms = Some(now.saturating_sub(since));
        self.checked_at = Some(wall);
        self.failure = None;
        if verdict == Verdict::Older {
            self.report.failed(Failure::Regression);
        }
        let Verdict::Newer(release) = verdict else {
            // Também é o caminho de uma oferta suspensa: o pacote que esperava é descartado.
            self.withdraw();
            self.current = true;
            return self.schedule.settled(now);
        };
        self.schedule.answered(now);
        self.current = false;
        if self.release.as_ref() != Some(&release) {
            self.withdraw();
            self.release = Some(*release);
            self.report.detected += 1;
        }
    }

    fn withdraw(&mut self) {
        self.release = None;
        self.ready = false;
        self.held = false;
        self.insisted = false;
    }

    pub fn downloading(&self) -> bool {
        self.transfer.is_some()
    }

    fn transferring(&mut self, attempt: u64) -> Option<&mut Transfer> {
        self.transfer.as_mut().filter(|transfer| transfer.attempt == attempt)
    }

    /// `false` manda parar: a tentativa foi substituída ou passou do tamanho anunciado.
    pub fn received(&mut self, attempt: u64, bytes: u64) -> bool {
        let size = self.release.as_ref().map_or(0, |release| release.size);
        self.transferring(attempt).is_some_and(|transfer| {
            transfer.received += bytes;
            transfer.received <= size
        })
    }

    pub fn verifying(&mut self, attempt: u64) {
        if let Some(transfer) = self.transferring(attempt) {
            transfer.verifying = true;
        }
    }

    /// `true` quando o pacote passou a ser o que vale.
    pub fn downloaded(&mut self, attempt: u64, result: Result<(), Failure>, now: u64) -> bool {
        let Some(Transfer { since, .. }) = self.transferring(attempt).copied() else {
            self.report.lost += 1;
            return false;
        };
        self.transfer = None;
        if let Err(failure) = result {
            self.failure = Some(failure);
            self.report.failed(failure);
            self.schedule.failed(now);
            return false;
        }
        self.ready = true;
        self.report.downloads_completed += 1;
        self.report.download_ms = Some(now.saturating_sub(since));
        self.schedule.settled(now);
        true
    }

    /// `InstallNow` só é conferido aqui; quem o executa é [`install::leave`].
    pub fn request(&mut self, request: Request) -> Result<(), Refusal> {
        if self.installing || self.release.is_none() || (request == Request::InstallNow && !self.ready) {
            return Err(Refusal::Stale);
        }
        match request {
            Request::InstallNow => {}
            Request::InstallOnExit => self.saved.scheduled = true,
            Request::Download => {
                self.insisted = true;
                self.failure = None;
            }
        }
        Ok(())
    }

    /// Tira a intenção de atualizar ao sair. Se a saída em andamento veio dela, desiste dessa saída também; entregue ao
    /// instalador, não há mais o que cancelar.
    pub fn cancel_schedule(&mut self) -> Result<(), Refusal> {
        if self.handed && self.leaving == Some(Mode::OnExit) {
            return Err(Refusal::Stale);
        }
        self.saved.scheduled = false;
        self.intent = false;
        self.cancelled |= self.installing && self.leaving == Some(Mode::OnExit);
        Ok(())
    }

    /// Desiste só da saída `exit`, até a entrega ao instalador. A intenção de atualizar ao sair continua.
    pub fn cancel_exit(&mut self, exit: u64) -> Result<(), Refusal> {
        if !self.installing || self.handed || exit != self.exit {
            return Err(Refusal::Stale);
        }
        self.cancelled = true;
        Ok(())
    }

    /// Fechar a janela durante a espera também desiste. `false`: não havia espera.
    pub fn cancel_waiting(&mut self) -> bool {
        self.cancelled |= self.awaiting;
        self.awaiting
    }

    pub fn acknowledge(&mut self) {
        self.saved.outcome = None;
    }

    fn begin(&mut self, mode: Mode) -> Result<Release, Refusal> {
        let release = self.release.clone().filter(|_| self.ready && !self.installing).ok_or(Refusal::Stale)?;
        self.installing = true;
        self.cancelled = false;
        self.exit = self.next();
        self.leaving = Some(mode);
        self.intent = self.saved.scheduled;
        self.failure = None;
        Ok(release)
    }

    /// Fim da saída: só aqui outra pode começar.
    fn stay(&mut self, held: bool) {
        self.installing = false;
        self.awaiting = false;
        self.handed = false;
        self.report.deferrals += u32::from(held);
    }

    /// A oferta que a pessoa aceitou ainda é a que vale, com o mesmo pacote.
    fn offered(&self, release: &Release) -> bool {
        self.installing && !self.cancelled && self.ready && self.release.as_ref() == Some(release)
    }

    fn attempt(&mut self, release: &Release, started: u64) -> bool {
        let offered = self.offered(release);
        if offered {
            let attempt = Attempt { version: release.version.clone(), notes: release.notes.clone(), started: Some(started) };
            self.saved = Saved { scheduled: false, attempt: Some(attempt), outcome: None, measure: self.saved.measure };
        }
        offered
    }

    /// Última conferência antes do instalador. Aceita, fecha o cancelamento sob a mesma trava.
    fn hand(&mut self, release: &Release) -> bool {
        let offered = self.offered(release);
        self.handed = offered;
        self.report.installs_requested += u32::from(offered);
        offered
    }

    /// Desiste sem erro e devolve a intenção que valia antes. `true` se havia uma tentativa registrada.
    fn give_up(&mut self) -> bool {
        let recorded = self.saved.attempt.take().is_some();
        self.saved.scheduled |= recorded && self.intent;
        recorded
    }

    fn install_failed(&mut self, failure: Failure) -> bool {
        self.failure = Some(failure);
        self.report.failed(failure);
        self.saved.attempt.take().is_some()
    }

    pub fn status(&self, page: Option<u64>, holds: &Holds) -> Status {
        let waiting = if self.ready { exit_holds(holds) } else { download_holds(holds, self.insisted) };
        let phase = if self.distribution.is_none() {
            Phase::Unavailable
        } else if self.installing {
            Phase::Installing
        } else if self.ready {
            match (self.saved.scheduled, waiting.is_empty()) {
                (true, _) => Phase::Scheduled,
                (_, false) => Phase::InstallHeld,
                _ => Phase::Ready,
            }
        } else if let Some(transfer) = self.transfer {
            if transfer.verifying {
                Phase::Verifying
            } else {
                Phase::Downloading
            }
        } else if self.checking.is_some() {
            Phase::Checking
        } else if self.failure.is_some() {
            Phase::Failed
        } else if self.release.is_some() {
            if waiting.is_empty() {
                Phase::Available
            } else {
                Phase::DownloadHeld
            }
        } else if self.current {
            Phase::Current
        } else {
            Phase::Idle
        };
        Status {
            page,
            phase,
            awaiting_check: self.awaiting.then_some(self.exit),
            release: self.release.as_ref().map(|release| ReleaseInfo {
                version: release.version.to_string(),
                published: release.published.clone(),
                notes: release.notes.clone(),
            }),
            progress: self
                .transfer
                .zip(self.release.as_ref())
                .map(|(transfer, release)| Progress { received: transfer.received, total: release.size }),
            holds: if self.release.is_some() { waiting } else { Holds::new() },
            checked_at: self.checked_at,
            failure: self.failure,
            outcome: self.saved.outcome.clone(),
            report: self.report,
        }
    }
}
