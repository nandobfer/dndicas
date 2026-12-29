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
    fn ask(&mut self, question: Question, release: &Release) -> Answer;
    fn save(&mut self, saved: &Saved) -> bool;
    fn install(&mut self, release: &Release, mode: Mode) -> Result<(), Failure>;
}

/// Uma saída por vez: o segundo pedido é recusado enquanto o primeiro não termina.
pub fn leave(updates: &Mutex<Updates>, mode: Mode, port: &mut impl Port) -> Result<Leaving, Refusal> {
    let state = || updates.lock().unwrap_or_else(PoisonError::into_inner);
    let release = state().begin()?;

    // A segunda volta pega o que começou enquanto a pessoa lia a pergunta.
    for asked in [false, true] {
        let holds = exit_holds(&port.activity());
        if !holds.is_empty() {
            state().stay(true);
            return Ok(match mode {
                Mode::OnExit if port.ask(Question::Busy, &release) == Answer::LeaveWithoutUpdating => Leaving::WithoutUpdating,
                _ => Leaving::Stay,
            });
        }
        if !asked {
            match port.ask(Question::Install(mode), &release) {
                Answer::Proceed => {}
                answer => {
                    state().stay(false);
                    return Ok(if answer == Answer::Stay { Leaving::Stay } else { Leaving::WithoutUpdating });
                }
            }
        }
    }

    // Sem registro da tentativa, a próxima abertura não teria como dizer se ela funcionou.
    let saved = state().attempt(&release);
    if !port.save(&saved) {
        state().install_failed(Failure::Storage);
        return Ok(Leaving::Stay);
    }
    if let Err(failure) = port.install(&release, mode) {
        let saved = {
            let mut updates = state();
            updates.install_failed(failure);
            updates.saved().clone()
        };
        port.save(&saved);
        return Ok(Leaving::Stay);
    }
    Ok(Leaving::Handed)
}
