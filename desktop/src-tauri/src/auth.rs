//! Tentativa de login externo em andamento. A prova que troca a autorização fica só na página; aqui passa a referência pública.

use crate::contracts::Refusal;

/// Prazo da tentativa no servidor.
pub const LIFETIME_MS: u64 = 10 * 60_000;
/// Quantas vezes a mesma tentativa pode abrir o navegador.
pub const MAX_OPENS: u32 = 5;
const REFERENCE_LENGTH: usize = 32;

#[derive(Debug)]
struct Attempt {
    reference: String,
    since: u64,
    opens: u32,
}

#[derive(Debug, Default)]
pub struct ExternalAuth {
    current: Option<Attempt>,
}

pub fn valid_reference(reference: &str) -> bool {
    reference.len() == REFERENCE_LENGTH && reference.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

impl ExternalAuth {
    /// Uma tentativa nova substitui a anterior. Repetir a mesma reabre a página, dentro do prazo dela.
    pub fn open(&mut self, reference: &str, now: u64) -> Result<(), Refusal> {
        if !valid_reference(reference) {
            return Err(Refusal::Invalid);
        }
        match self.current.as_mut().filter(|attempt| attempt.reference == reference) {
            Some(attempt) if now.saturating_sub(attempt.since) >= LIFETIME_MS => {
                self.current = None;
                Err(Refusal::Stale)
            }
            Some(attempt) if attempt.opens >= MAX_OPENS => Err(Refusal::TooMany),
            Some(attempt) => {
                attempt.opens += 1;
                Ok(())
            }
            None => {
                self.current = Some(Attempt { reference: reference.into(), since: now, opens: 1 });
                Ok(())
            }
        }
    }

    /// Encerra a tentativa atual. Resposta tardia de outra, já trocada, cancelada ou vencida, é recusada.
    pub fn finish(&mut self, reference: &str, now: u64) -> Result<(), Refusal> {
        if self.current.as_ref().is_none_or(|attempt| attempt.reference != reference) {
            return Err(Refusal::Stale);
        }
        let attempt = self.current.take();
        if attempt.is_some_and(|attempt| now.saturating_sub(attempt.since) >= LIFETIME_MS) {
            return Err(Refusal::Stale);
        }
        Ok(())
    }
}
