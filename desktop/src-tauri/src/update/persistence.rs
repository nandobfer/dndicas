//! Estado mínimo entre aberturas: a intenção de atualizar ao sair e a instalação que ainda precisa ser confirmada.

use std::{
    fs, io,
    io::Write,
    path::{Path, PathBuf},
    sync::{Mutex, PoisonError},
};

use semver::Version;
use serde::{Deserialize, Serialize};

const FILE: &str = "atualizacao.json";
const MAX_BYTES: u64 = 256 * 1024;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Attempt {
    pub version: Version,
    pub notes: String,
    /// Início, em milissegundos desde 1970. O instalador o repete na marca que deixa ao terminar.
    #[serde(default)]
    pub started: Option<u64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Ending {
    Confirmed,
    NotCompleted,
}

/// Desfecho mostrado uma vez, até a página dizer que o apresentou.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Outcome {
    pub ending: Ending,
    pub version: Version,
    pub notes: String,
}

/// Instalação confirmada que ainda espera a marca do instalador: o executável novo já abre antes de ele terminar.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Measure {
    pub started: u64,
    /// Depois disto a marca não vem mais. Milissegundos desde 1970.
    pub until: u64,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct Saved {
    pub scheduled: bool,
    pub attempt: Option<Attempt>,
    pub outcome: Option<Outcome>,
    pub measure: Option<Measure>,
}

impl Saved {
    /// Compara a tentativa pendente com a versão que abriu de fato. O início do instalador não prova nada.
    pub fn resolve(&mut self, installed: &Version) -> Option<Ending> {
        let Attempt { version, notes, .. } = self.attempt.take()?;
        let ending = if *installed >= version { Ending::Confirmed } else { Ending::NotCompleted };
        self.outcome = Some(match ending {
            Ending::Confirmed if *installed != version => Outcome { ending, version: installed.clone(), notes: String::new() },
            _ => Outcome { ending, version, notes },
        });
        Some(ending)
    }
}

/// Duração pela marca do instalador (`installer.nsh`): o início que ele recebeu e o término, em `FILETIME`. Marca de outra
/// tentativa, ou relógio acertado para trás no meio: sem medida.
pub fn installed_in(mark: &str, started: u64) -> Option<u64> {
    /// De 1601, origem do `FILETIME`, até 1970.
    const EPOCH_MS: u64 = 11_644_473_600_000;
    let (attempt, finished) = mark.trim().split_once(' ')?;
    if attempt.parse() != Ok(started) {
        return None;
    }
    let finished: u64 = finished.parse().ok()?;
    (finished / 10_000).checked_sub(EPOCH_MS)?.checked_sub(started)
}

#[derive(Debug)]
pub struct Store {
    path: PathBuf,
    turn: Mutex<()>,
}

impl Store {
    pub fn new(folder: &Path) -> Self {
        Self { path: folder.join(FILE), turn: Mutex::default() }
    }

    /// Arquivo ausente, grande demais ou corrompido vale como nenhum estado.
    pub fn load(&self) -> Saved {
        let small = fs::metadata(&self.path).is_ok_and(|file| file.len() <= MAX_BYTES);
        small.then(|| fs::read(&self.path).ok()).flatten().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default()
    }

    /// Troca o arquivo inteiro de uma vez: uma queda no meio deixa o anterior. Uma gravação por vez, e `latest` só é lido na
    /// vez dela: a última a gravar leva sempre o estado mais novo.
    pub fn save(&self, latest: impl FnOnce() -> Saved) -> io::Result<()> {
        let _turn = self.turn.lock().unwrap_or_else(PoisonError::into_inner);
        let saved = latest();
        let draft = self.path.with_extension("tmp");
        let mut file = fs::File::create(&draft)?;
        file.write_all(&serde_json::to_vec(&saved)?)?;
        file.sync_all()?;
        drop(file);
        fs::rename(&draft, &self.path)
    }
}
