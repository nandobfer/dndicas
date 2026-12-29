//! Encerrar e instalar. O instalador fecha o aplicativo, então toda conferência acontece antes dele.

use std::sync::{Mutex, PoisonError};

use super::{
    activity::{exit_holds, Holds},
    diagnostics::Failure,
    manifest::Release,
    persistence::Saved,
    Updates,
};
use crate::contracts::Refusal;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Mode {
    /// Fecha, instala e abre de novo.
    Now,
    /// A pessoa já estava fechando: instala e continua fechado.
    OnExit,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Question {
    Install(Mode),
    /// Fechando com atividade em andamento.
    Busy,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Answer {
    Proceed,
    Stay,
    LeaveWithoutUpdating,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Leaving {
    Stay,
    WithoutUpdating,
    /// O instalador assumiu.
    Handed,
}

/// O que depende do sistema.
pub trait Port {
    /// Pergunta à página o que está em andamento agora.
    fn activity(&mut self) -> Holds;
    /// O que já se sabe, sem perguntar: inclui o que a página avisou depois da última resposta.
    fn known(&mut self) -> Holds;
    fn ask(&mut self, question: Question, release: &Release) -> Answer;
    /// Impede, ou volta a permitir, ações e navegações na janela. `false`: não foi possível.
    fn freeze(&mut self, on: bool) -> bool;
    /// Milissegundos desde 1970.
    fn clock(&mut self) -> u64;
    /// `latest` é lido só na vez desta gravação.
    fn save(&mut self, latest: &dyn Fn() -> Saved) -> bool;
    fn install(&mut self, release: &Release, mode: Mode) -> Result<(), Failure>;
}

enum Stop {
    Busy,
    /// A oferta mudou ou foi retirada depois da pergunta.
    Withdrawn,
    Failed(Failure),
}

/// Uma saída por vez: o segundo pedido é recusado enquanto o primeiro não termina.
pub fn leave(updates: &Mutex<Updates>, mode: Mode, port: &mut impl Port) -> Result<Leaving, Refusal> {
    let state = || updates.lock().unwrap_or_else(PoisonError::into_inner);
    let release = state().begin()?;
    let scheduled = state().saved().scheduled;
    if !exit_holds(&port.activity()).is_empty() {
        state().stay(true);
        return Ok(busy(mode, port, &release));
    }
    match port.ask(Question::Install(mode), &release) {
        Answer::Proceed => {}
        answer => {
            state().stay(false);
            return Ok(if answer == Answer::Stay { Leaving::Stay } else { Leaving::WithoutUpdating });
        }
    }
    let Err(stop) = hand_over(updates, mode, port, &release) else { return Ok(Leaving::Handed) };

    port.freeze(false);
    let recorded = match stop {
        Stop::Failed(failure) => state().install_failed(failure),
        Stop::Busy | Stop::Withdrawn => state().give_up(scheduled),
    };
    if recorded {
        port.save(&|| state().saved().clone());
    }
    Ok(match (stop, mode) {
        (Stop::Busy, _) => {
            state().stay(true);
            busy(mode, port, &release)
        }
        // A pessoa já estava saindo, e não há mais o que instalar.
        (Stop::Withdrawn, Mode::OnExit) => Leaving::WithoutUpdating,
        _ => Leaving::Stay,
    })
}

/// Do aceite ao instalador, com a janela parada: nada novo começa entre a última resposta e o fim do processo.
fn hand_over(updates: &Mutex<Updates>, mode: Mode, port: &mut impl Port, release: &Release) -> Result<(), Stop> {
    let state = || updates.lock().unwrap_or_else(PoisonError::into_inner);
    if !port.freeze(true) || !exit_holds(&port.activity()).is_empty() {
        return Err(Stop::Busy);
    }
    // Ao sair, a próxima abertura depende da pessoa: o intervalo não mediria a instalação.
    let started = (mode == Mode::Now).then(|| port.clock());
    if !state().attempt(release, started) {
        return Err(Stop::Withdrawn);
    }
    // Sem registro da tentativa, a próxima abertura não teria como dizer se ela funcionou.
    if !port.save(&|| state().saved().clone()) {
        return Err(Stop::Failed(Failure::Storage));
    }
    // A gravação leva tempo: o que chegou enquanto isso ainda conta.
    if !exit_holds(&port.known()).is_empty() {
        return Err(Stop::Busy);
    }
    if !state().hand(release) {
        return Err(Stop::Withdrawn);
    }
    port.install(release, mode).map_err(Stop::Failed)
}

fn busy(mode: Mode, port: &mut impl Port, release: &Release) -> Leaving {
    if mode == Mode::OnExit && port.ask(Question::Busy, release) == Answer::LeaveWithoutUpdating {
        Leaving::WithoutUpdating
    } else {
        Leaving::Stay
    }
}
