#![allow(dead_code)]

use std::{
    fs,
    path::PathBuf,
    sync::{
        atomic::{AtomicU64, Ordering},
        Arc,
    },
};

use dndicas_desktop::{
    cache::{
        store::{MapCache, Ports},
        Address, Header,
    },
    contracts::Refusal,
};

pub const MAP: &[u8] = b"conteudo do mapa publicado";
/// 32 bytes em base64.
pub const KEY: &str = "AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE=";
pub const OTHER_KEY: &str = "AgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgI=";
/// Livre informado como indisponível.
pub const UNKNOWN: u64 = u64::MAX;
pub const GIB: u64 = 1024 * 1024 * 1024;

static COUNT: AtomicU64 = AtomicU64::new(0);

/// Pasta temporária própria, relógio e espaço livre controlados.
pub struct Lab {
    root: PathBuf,
    pub folder: PathBuf,
    pub now: Arc<AtomicU64>,
    pub free: Arc<AtomicU64>,
}

impl Lab {
    pub fn new() -> Self {
        let root = std::env::temp_dir().join(format!("dndicas-mapas-{}-{}", std::process::id(), COUNT.fetch_add(1, Ordering::SeqCst)));
        let folder = root.join("mapas").join("site");
        Self { root, folder, now: Arc::new(AtomicU64::new(1_000)), free: Arc::new(AtomicU64::new(100 * GIB)) }
    }

    pub fn open(&self) -> MapCache {
        let (now, free) = (self.now.clone(), self.free.clone());
        let ports = Ports {
            now: Box::new(move || now.fetch_add(1, Ordering::SeqCst)),
            free: Box::new(move |_| Some(free.load(Ordering::SeqCst)).filter(|free| *free != UNKNOWN)),
            step: Box::new(|_| {}),
        };
        MapCache::open(self.folder.clone(), ports).unwrap()
    }

    /// Tudo na pasta além do índice.
    pub fn files(&self) -> Vec<PathBuf> {
        fs::read_dir(&self.folder).unwrap().map(|file| file.unwrap().path()).filter(|path| !path.ends_with("indice.json")).collect()
    }
}

impl Drop for Lab {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.root);
    }
}

pub fn at(slot: &str) -> Address {
    Address { account: "ana".into(), campaign: "mesa".into(), access: "player:1".into(), slot: slot.into() }
}

pub fn header(slot: &str, tag: &str, generation: u64) -> Header {
    Header { at: at(slot), tag: tag.into(), key: KEY.into(), generation }
}

pub fn save(cache: &MapCache, slot: &str, tag: &str, body: &[u8]) -> Result<(), Refusal> {
    let generation = cache.find(&at(slot)).unwrap().generation;
    cache.write(header(slot, tag, generation), body.to_vec())
}
