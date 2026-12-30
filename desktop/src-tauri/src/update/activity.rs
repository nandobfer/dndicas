//! O que impede de baixar ou de encerrar o aplicativo. A página informa só categorias; sem informação atual, a resposta é "não pode".

use std::collections::BTreeSet;

use serde::{Deserialize, Deserializer, Serialize};

use crate::contracts::Refusal;

/// A página repete o estado a cada 20 s; oculta, o WebView2 pode espaçar isso para um minuto.
pub const FRESH_MS: u64 = 90_000;
pub const MAX_HOLDS: usize = 32;

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Hold {
    Table,
    Call,
    Recording,
    Preparation,
    Map,
    Sheet,
    Journal,
    PlayQueue,
    Uploads,
    Editing,
    /// Daqui em diante, só o aplicativo decide.
    Unknown,
    Navigating,
    Metered,
    Offline,
}

/// Categoria criada por um site mais novo ainda é um impedimento.
impl<'de> Deserialize<'de> for Hold {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        Ok(match String::deserialize(deserializer)?.as_str() {
            "table" => Hold::Table,
            "call" => Hold::Call,
            "recording" => Hold::Recording,
            "preparation" => Hold::Preparation,
            "map" => Hold::Map,
            "sheet" => Hold::Sheet,
            "journal" => Hold::Journal,
            "play-queue" => Hold::PlayQueue,
            "uploads" => Hold::Uploads,
            _ => Hold::Editing,
        })
    }
}

pub type Holds = BTreeSet<Hold>;

#[derive(Debug)]
struct Report {
    at: u64,
    holds: Holds,
    frozen: bool,
}

#[derive(Debug, Default)]
pub struct Activity {
    page: u64,
    navigation: Option<u64>,
    navigating: bool,
    report: Option<Report>,
    /// A janela foi parada: só vale o que a página disser depois de parar também.
    freezing: bool,
    asked: u64,
    answered: u64,
}

impl Activity {
    /// Começou uma navegação, ou a página caiu: o que se sabia não vale mais, nem o que ela ainda mandar.
    pub fn navigated(&mut self) {
        self.page += 1;
        self.navigating = true;
        self.navigation = None;
        self.report = None;
    }

    pub fn identified(&mut self, navigation: u64) {
        self.navigation = Some(navigation);
    }

    /// O documento novo já substituiu o anterior.
    pub fn committed(&mut self) {
        self.navigating = false;
    }

    /// Fim sem troca de documento, como um download: a página atual volta a poder informar.
    pub fn completed(&mut self, navigation: u64) {
        if self.navigation == Some(navigation) {
            self.navigating = false;
        }
    }

    /// Número que a página precisa repetir ao informar as atividades.
    pub fn page(&self) -> Option<u64> {
        (!self.navigating).then_some(self.page)
    }

    pub fn freeze(&mut self, on: bool) {
        self.freezing = on;
    }

    /// `frozen`: a página confirma que está parada. Um site que não conhece o bloqueio nunca confirma.
    pub fn report(&mut self, now: u64, page: u64, probe: Option<u64>, frozen: bool, holds: Vec<Hold>) -> Result<(), Refusal> {
        if holds.len() > MAX_HOLDS {
            return Err(Refusal::Invalid);
        }
        if self.page() != Some(page) {
            return Err(Refusal::Stale);
        }
        self.report = Some(Report { at: now, holds: holds.into_iter().collect(), frozen });
        if probe == Some(self.asked) {
            self.answered = self.asked;
        }
        Ok(())
    }

    /// Pede à página uma confirmação de agora.
    pub fn ask(&mut self) -> u64 {
        self.asked += 1;
        self.asked
    }

    pub fn answered(&self, probe: u64) -> bool {
        self.answered == probe
    }

    pub fn holds(&self, now: u64) -> Holds {
        match &self.report {
            _ if self.navigating => Holds::from([Hold::Navigating]),
            Some(Report { frozen: false, .. }) if self.freezing => Holds::from([Hold::Unknown]),
            Some(Report { at, holds, .. }) if now.saturating_sub(*at) < FRESH_MS => holds.clone(),
            _ => Holds::from([Hold::Unknown]),
        }
    }
}

/// Impedem começar o download. A chamada também interrompe um que já começou.
pub fn download_holds(holds: &Holds, insisted: bool) -> Holds {
    holds
        .iter()
        .copied()
        .filter(|hold| match hold {
            Hold::Call | Hold::Unknown | Hold::Navigating => true,
            Hold::Metered | Hold::Offline => !insisted,
            _ => false,
        })
        .collect()
}

/// Impedem encerrar o aplicativo. O pacote já está no computador: a rede não importa.
pub fn exit_holds(holds: &Holds) -> Holds {
    holds.iter().copied().filter(|hold| !matches!(hold, Hold::Metered | Hold::Offline)).collect()
}
