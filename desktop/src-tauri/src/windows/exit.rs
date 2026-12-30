//! Fechar o aplicativo com auxiliares abertas: a página confere antes o que ainda não foi salvo em cada uma.

use serde::Deserialize;

/// Sem nenhuma resposta da página neste prazo, um novo pedido fecha.
pub const ANSWER_MS: u64 = 10_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Decision {
    /// A página está perguntando à pessoa, sem prazo.
    Wait,
    Stay,
    Leave,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Next {
    Close,
    AskPage,
    /// A pergunta já está na tela.
    Hold,
}

#[derive(Debug, Default)]
pub struct ExitGate {
    asked: Option<u64>,
    waiting: bool,
    allowed: bool,
}

impl ExitGate {
    pub fn requested(&mut self, auxiliaries: usize, now: u64) -> Next {
        let silent = self.asked.is_some_and(|at| now.saturating_sub(at) >= ANSWER_MS);
        if auxiliaries == 0 || self.allowed || (silent && !self.waiting) {
            *self = Self::default();
            return Next::Close;
        }
        if self.waiting {
            return Next::Hold;
        }
        // Pedidos repetidos não adiam o prazo.
        self.asked.get_or_insert(now);
        Next::AskPage
    }

    /// `false` quando não havia pedido para responder.
    pub fn answered(&mut self, decision: Decision) -> bool {
        if self.asked.is_none() {
            return false;
        }
        match decision {
            Decision::Wait => self.waiting = true,
            Decision::Stay => *self = Self::default(),
            Decision::Leave => self.allowed = true,
        }
        true
    }

    /// Outra página não conhece a pergunta da anterior.
    pub fn page_gone(&mut self) {
        *self = Self::default();
    }
}
