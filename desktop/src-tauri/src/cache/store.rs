//! Leitura, gravação e limpeza. Cifra e disco correm sem a trava; cada operação confere, ao terminar, se ainda vale.

use std::{
    collections::{HashMap, HashSet},
    fs::{self, File},
    io::{self, Read, Write},
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard, PoisonError, TryLockError},
};

use aes_gcm::{
    aead::{AeadCore, AeadInPlace, KeyInit, OsRng},
    Aes256Gcm, Nonce,
};
use serde::Serialize;

use super::{
    budget,
    diagnostics::{Counts, Discard, Fault, Status},
    index::{Entry, Index, Place, INDEX_FILE},
    is_tag, random_name, Address, Header, Key, Target, MAX_FILE,
};
use crate::contracts::Refusal;

const MAGIC: &[u8] = b"DNDMAPA1";
const NONCE: usize = 12;
const SEAL: usize = 16;
const OVERHEAD: u64 = (MAGIC.len() + NONCE + SEAL) as u64;

/// Quanto se escreve por vez, para a medição do espaço não esperar o arquivo inteiro.
const CHUNK: usize = 1024 * 1024;

type Clock = Box<dyn Fn() -> u64 + Send + Sync>;
type Space = Box<dyn Fn(&Path) -> Option<u64> + Send + Sync>;

/// Momentos da escrita de um bloco do provisório, na ordem em que acontecem.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Step {
    /// Ainda sem a vez de escrever.
    Ready,
    /// Uma medição do espaço ou outra escrita está com a vez.
    Blocked,
    Written,
}

pub struct Ports {
    /// Milissegundos desde 1970: o uso é comparado entre aberturas do aplicativo.
    pub now: Clock,
    /// Bytes livres no volume da pasta.
    pub free: Space,
    /// Só observa, para os testes controlarem a ordem entre escrita e medição. No aplicativo, não faz nada.
    pub step: Box<dyn Fn(Step) + Send + Sync>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Candidate {
    pub tag: String,
    pub bytes: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Found {
    /// Devolva-a ao gravar: uma limpeza nesse meio-tempo invalida o que já estava a caminho.
    pub generation: u64,
    /// Ainda sem confirmação do servidor.
    pub entry: Option<Candidate>,
}

struct State {
    index: Index,
    /// Só cresce.
    generation: u64,
    /// Conta, campanha e acesso da última consulta.
    context: Option<(String, String, String)>,
    /// Gravações em curso: bytes de cada uma, pelo nome do arquivo. Ocupam lugar até `commit` ou desistência.
    reserved: HashMap<String, u64>,
    /// Fora do índice, mas o sistema não deixou apagar.
    doomed: Vec<String>,
    broken: bool,
    counts: Counts,
}

pub struct MapCache {
    folder: PathBuf,
    ports: Ports,
    state: Mutex<State>,
    /// Ninguém escreve provisório durante a medição do espaço. Quem a segura não pede `state`: a ordem é `state`, depois `disk`.
    disk: Mutex<()>,
}

/// Gravação cifrada em arquivo provisório, à espera de `commit`. Abandonada, apaga o provisório e devolve o lugar reservado.
pub struct Staged<'a> {
    cache: &'a MapCache,
    temp: PathBuf,
    entry: Entry,
    place: Place,
    generation: u64,
}

impl Drop for Staged<'_> {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.temp);
        self.cache.lock().reserved.remove(&self.entry.file);
    }
}

fn seal_context(place: &Place, tag: &str) -> Vec<u8> {
    [&place.account, &place.campaign, &place.access, &place.slot, tag].join("\n").into_bytes()
}

fn encrypt(key: &Key, context: &[u8], mut body: Vec<u8>) -> Option<Vec<u8>> {
    let nonce = Aes256Gcm::generate_nonce(&mut OsRng);
    Aes256Gcm::new(&key.0.into()).encrypt_in_place(&nonce, context, &mut body).ok()?;
    body.splice(..0, MAGIC.iter().copied().chain(nonce));
    Some(body)
}

fn decrypt(key: &Key, context: &[u8], mut file: Vec<u8>) -> Option<Vec<u8>> {
    if (file.len() as u64) < OVERHEAD || !file.starts_with(MAGIC) {
        return None;
    }
    let mut body = file.split_off(MAGIC.len() + NONCE);
    let nonce = Nonce::from_slice(&file[MAGIC.len()..]);
    Aes256Gcm::new(&key.0.into()).decrypt_in_place(nonce, context, &mut body).ok()?;
    Some(body)
}

fn read_file(path: &Path) -> io::Result<Vec<u8>> {
    let mut body = Vec::new();
    File::open(path)?.take(MAX_FILE + OVERHEAD + 1).read_to_end(&mut body)?;
    Ok(body)
}

impl State {
    fn remove(&mut self, reason: Discard, leaves: impl Fn(&Entry) -> bool) -> bool {
        let State { index, doomed, counts, .. } = self;
        let before = index.entries.len();
        index.entries.retain(|entry| {
            let leaving = leaves(entry);
            if leaving {
                doomed.push(entry.file.clone());
                counts.discard(reason);
            }
            !leaving
        });
        index.entries.len() != before
    }

    /// Primeiro o índice: sem ele, nada do que saiu volta a valer, mesmo que o arquivo demore a sair do disco.
    fn persist(&mut self, folder: &Path) {
        self.broken = self.index.save(folder).is_err();
        if self.broken {
            self.counts.fault(Fault::Index);
            // Sem índice, a próxima abertura descarta todos os arquivos.
            let _ = fs::remove_file(folder.join(INDEX_FILE));
        }
        self.sweep(folder);
    }

    fn sweep(&mut self, folder: &Path) {
        self.doomed.retain(|file| fs::remove_file(folder.join(file)).is_err_and(|error| error.kind() != io::ErrorKind::NotFound));
    }

    /// Abre lugar para o que está reservado.
    fn prune(&mut self, limit: u64, now: u64) -> bool {
        let leaving = budget::excess(&self.index.entries, limit, self.reserved.values().sum(), self.reserved.len(), now);
        for (file, reason) in &leaving {
            self.remove(*reason, |entry| entry.file == *file);
        }
        !leaving.is_empty()
    }
}

impl MapCache {
    /// Aproveita o que está íntegro no índice e apaga o resto da pasta: provisórios, órfãos e pastas de outro endereço.
    pub fn open(folder: PathBuf, ports: Ports) -> io::Result<Self> {
        fs::create_dir_all(&folder)?;
        if let Some(root) = folder.parent() {
            for other in fs::read_dir(root)?.flatten().filter(|other| other.path() != folder) {
                let _ = fs::remove_dir_all(other.path());
            }
        }
        let mut counts = Counts::default();
        let mut index = match fs::read_to_string(folder.join(INDEX_FILE)) {
            Ok(text) => Index::read(&text).unwrap_or_else(|| {
                counts.fault(Fault::Index);
                Index::default()
            }),
            Err(_) => Index::default(),
        };
        index.entries.retain(|entry| {
            let whole = fs::metadata(folder.join(&entry.file)).is_ok_and(|file| file.len() == entry.bytes);
            if !whole {
                counts.discard(Discard::Corrupt);
            }
            whole
        });
        let known: HashSet<&str> = index.entries.iter().map(|entry| entry.file.as_str()).collect();
        for file in fs::read_dir(&folder)?.flatten() {
            if !file.file_name().to_str().is_some_and(|name| name == INDEX_FILE || known.contains(name)) {
                let _ = fs::remove_file(file.path());
            }
        }
        let mut state = State { index, generation: 1, context: None, reserved: HashMap::new(), doomed: Vec::new(), broken: false, counts };
        state.persist(&folder);
        Ok(Self { folder, ports, state: Mutex::new(state), disk: Mutex::new(()) })
    }

    fn lock(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(PoisonError::into_inner)
    }

    fn limit(&self, state: &State) -> Option<u64> {
        // Os provisórios já saíram do espaço livre e continuam na reserva: sem devolvê-los aqui, contariam em dobro.
        // As duas medidas são do mesmo instante: a escrita espera.
        let _still = self.disk.lock().unwrap_or_else(PoisonError::into_inner);
        let staged: u64 = state.reserved.keys().filter_map(|file| fs::metadata(self.temp(file)).ok()).map(|file| file.len()).sum();
        (self.ports.free)(&self.folder).map(|free| budget::limit(free, state.index.bytes() + staged))
    }

    fn temp(&self, file: &str) -> PathBuf {
        self.folder.join(format!("{file}.parte"))
    }

    fn write_temp(&self, path: &Path, sealed: &[u8]) -> io::Result<()> {
        let mut file = File::create(path)?;
        for part in sealed.chunks(CHUNK) {
            (self.ports.step)(Step::Ready);
            let writing = match self.disk.try_lock() {
                Ok(guard) => guard,
                Err(TryLockError::Poisoned(poisoned)) => poisoned.into_inner(),
                Err(TryLockError::WouldBlock) => {
                    (self.ports.step)(Step::Blocked);
                    self.disk.lock().unwrap_or_else(PoisonError::into_inner)
                }
            };
            file.write_all(part)?;
            drop(writing);
            (self.ports.step)(Step::Written);
        }
        file.sync_all()
    }

    /// Candidato para este lugar. Outra conta ou outro acesso à mesma campanha apaga o que era do anterior.
    pub fn find(&self, at: &Address) -> Result<Found, Refusal> {
        if !at.valid() {
            return Err(Refusal::Invalid);
        }
        let mut state = self.lock();
        let place = state.index.place(at);
        let context = (place.account.clone(), place.campaign.clone(), place.access.clone());
        if state.context.as_ref() != Some(&context) {
            if state.context.replace(context).is_some() {
                state.generation += 1;
            }
            let stale =
                |entry: &Entry| entry.account != place.account || (entry.campaign == place.campaign && entry.access != place.access);
            if state.remove(Discard::Revoked, stale) {
                state.persist(&self.folder);
            }
        }
        let entry = state.index.entries.iter().find(|entry| entry.at(&place)).filter(|_| !state.broken);
        Ok(Found { generation: state.generation, entry: entry.map(|entry| Candidate { tag: entry.tag.clone(), bytes: entry.bytes }) })
    }

    /// Só depois de o servidor confirmar `tag` e entregar a chave.
    pub fn read(&self, at: &Address, tag: &str, key: &str) -> Result<Vec<u8>, Refusal> {
        let key = Key::parse(key).filter(|_| at.valid()).ok_or(Refusal::Invalid)?;
        let (place, entry, generation) = {
            let state = self.lock();
            let place = state.index.place(at);
            let entry = state.index.entries.iter().find(|entry| entry.at(&place) && entry.tag == tag).filter(|_| !state.broken).cloned();
            (place, entry.ok_or(Refusal::Stale)?, state.generation)
        };
        let content = match read_file(&self.folder.join(&entry.file)) {
            Ok(file) => decrypt(&key, &seal_context(&place, tag), file).ok_or(Fault::Integrity),
            Err(_) => Err(Fault::Read),
        };
        let mut state = self.lock();
        if state.generation != generation {
            return Err(Refusal::Stale);
        }
        match content {
            Ok(body) => {
                let now = (self.ports.now)();
                if let Some(kept) = state.index.entries.iter_mut().find(|kept| kept.file == entry.file) {
                    kept.used = now;
                }
                // Perder só o momento do uso não desfaz a leitura.
                let _ = state.index.save(&self.folder);
                Ok(body)
            }
            Err(fault) => {
                state.counts.fault(fault);
                state.remove(Discard::Corrupt, |kept| kept.file == entry.file);
                state.persist(&self.folder);
                Err(Refusal::Failed)
            }
        }
    }

    pub fn write(&self, header: Header, body: Vec<u8>) -> Result<(), Refusal> {
        match self.stage(header, body)? {
            Some(staged) => self.commit(staged),
            None => Ok(()),
        }
    }

    /// `None`: este arquivo já está guardado.
    pub fn stage(&self, header: Header, body: Vec<u8>) -> Result<Option<Staged<'_>>, Refusal> {
        let size = body.len() as u64;
        let key = Key::parse(&header.key).filter(|_| header.at.valid() && is_tag(&header.tag)).ok_or(Refusal::Invalid)?;
        if size == 0 || size > MAX_FILE {
            return Err(Refusal::Invalid);
        }
        let bytes = size + OVERHEAD;
        let file = random_name();
        let place = {
            let mut state = self.lock();
            if state.generation != header.generation {
                state.counts.late += 1;
                return Err(Refusal::Stale);
            }
            if state.broken {
                state.persist(&self.folder);
                if state.broken {
                    return Err(Refusal::Failed);
                }
            }
            let place = state.index.place(&header.at);
            if state.index.entries.iter().any(|entry| entry.at(&place) && entry.tag == header.tag) {
                return Ok(None);
            }
            let reserved: u64 = state.reserved.values().sum();
            let room = state.reserved.len() < budget::MAX_ENTRIES;
            let Some(limit) = self.limit(&state).filter(|limit| room && reserved + bytes <= *limit) else {
                state.counts.fault(Fault::Space);
                return Err(Refusal::Failed);
            };
            // Na mesma vez da trava: a próxima gravação já encontra este lugar ocupado.
            state.reserved.insert(file.clone(), bytes);
            if state.prune(limit, (self.ports.now)()) {
                state.persist(&self.folder);
            }
            place
        };
        let staged = Staged {
            cache: self,
            temp: self.temp(&file),
            entry: Entry {
                file,
                account: place.account.clone(),
                campaign: place.campaign.clone(),
                access: place.access.clone(),
                slot: place.slot.clone(),
                tag: header.tag,
                bytes,
                used: 0,
            },
            place,
            generation: header.generation,
        };
        let written = encrypt(&key, &seal_context(&staged.place, &staged.entry.tag), body)
            .is_some_and(|sealed| self.write_temp(&staged.temp, &sealed).is_ok());
        if !written {
            self.lock().counts.fault(Fault::Write);
            return Err(Refusal::Failed);
        }
        Ok(Some(staged))
    }

    pub fn commit(&self, staged: Staged<'_>) -> Result<(), Refusal> {
        let mut state = self.lock();
        if state.generation != staged.generation {
            state.counts.late += 1;
            return Err(Refusal::Stale);
        }
        if fs::rename(&staged.temp, self.folder.join(&staged.entry.file)).is_err() {
            state.counts.fault(Fault::Write);
            return Err(Refusal::Failed);
        }
        state.reserved.remove(&staged.entry.file);
        state.remove(Discard::Replaced, |entry| entry.same_slot(&staged.place));
        state.index.entries.push(Entry { used: (self.ports.now)(), ..staged.entry.clone() });
        state.persist(&self.folder);
        if state.broken {
            Err(Refusal::Failed)
        } else {
            Ok(())
        }
    }

    /// Vale na hora, inclusive para o que está sendo gravado. O arquivo que o sistema segurar sai depois.
    pub fn forget(&self, target: &Target) -> Result<Status, Refusal> {
        if !target.valid() {
            return Err(Refusal::Invalid);
        }
        let mut state = self.lock();
        let hash = |field, value: &str| state.index.hash(field, value);
        let leaves: Box<dyn Fn(&Entry) -> bool> = match target {
            Target::Slot { account, campaign, slot } => {
                let (account, campaign, slot) = (hash("account", account), hash("campaign", campaign), hash("slot", slot));
                Box::new(move |entry| entry.account == account && entry.campaign == campaign && entry.slot == slot)
            }
            Target::Campaign { campaign } => {
                let campaign = hash("campaign", campaign);
                Box::new(move |entry| entry.campaign == campaign)
            }
            Target::Others { account } => {
                let account = hash("account", account);
                // A mesma conta de sempre: nada a invalidar.
                let same = state.context.as_ref().is_none_or(|(current, ..)| *current == account);
                if same && state.index.entries.iter().all(|entry| entry.account == account) {
                    return Ok(self.report(&state));
                }
                Box::new(move |entry| entry.account != account)
            }
        };
        state.generation += 1;
        state.remove(Discard::Revoked, leaves);
        state.persist(&self.folder);
        Ok(self.report(&state))
    }

    pub fn clear(&self) -> Status {
        let mut state = self.lock();
        state.generation += 1;
        state.remove(Discard::Cleared, |_| true);
        state.persist(&self.folder);
        self.report(&state)
    }

    /// Refaz o que ficou pendente e acompanha o espaço livre.
    pub fn maintain(&self) {
        let mut state = self.lock();
        let pruned = self.limit(&state).is_some_and(|limit| state.prune(limit, (self.ports.now)()));
        if pruned || state.broken {
            state.persist(&self.folder);
        } else {
            state.sweep(&self.folder);
        }
    }

    pub fn status(&self) -> Status {
        self.report(&self.lock())
    }

    fn report(&self, state: &State) -> Status {
        Status {
            available: !state.broken,
            bytes: state.index.bytes(),
            limit: self.limit(state),
            files: state.index.entries.len() as u32,
            pending: state.doomed.len() as u32,
            discards: state.counts.discards,
            faults: state.counts.faults,
            late: state.counts.late,
        }
    }
}
