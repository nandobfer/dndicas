//! O cache de mapas no Windows: pasta do aplicativo, espaço livre do volume e manutenção fora da thread da janela.

use std::{
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    thread,
    time::{SystemTime, UNIX_EPOCH},
};

use windows::{core::HSTRING, Win32::Storage::FileSystem::GetDiskFreeSpaceExW};

use dndicas_desktop::{
    cache::{
        folder,
        store::{MapCache, Ports},
    },
    contracts::Refusal,
    scope::AppScope,
};

use super::windows::lock;

const MAINTAIN_EVERY_TICKS: u64 = 5 * 60;

fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |elapsed| elapsed.as_millis() as u64)
}

fn free(folder: &Path) -> Option<u64> {
    let mut bytes = 0;
    unsafe { GetDiskFreeSpaceExW(&HSTRING::from(folder), Some(&mut bytes), None, None) }.ok().map(|()| bytes)
}

/// Aberto no primeiro uso, já fora da thread da janela. Se a pasta não puder ser aberta, o próximo pedido tenta de novo.
pub struct Cache {
    folder: PathBuf,
    opened: Mutex<Option<Arc<MapCache>>>,
}

impl Cache {
    pub fn new(base: &Path, scope: &AppScope) -> Self {
        Self { folder: folder(base, scope), opened: Mutex::default() }
    }

    pub fn get(&self) -> Result<Arc<MapCache>, Refusal> {
        let mut opened = lock(&self.opened);
        if let Some(cache) = &*opened {
            return Ok(cache.clone());
        }
        let ports = Ports { now: Box::new(now), free: Box::new(free), step: Box::new(|_| {}) };
        let cache = Arc::new(MapCache::open(self.folder.clone(), ports).map_err(|_| Refusal::Failed)?);
        *opened = Some(cache.clone());
        Ok(cache)
    }

    pub fn tick(&self, tick: u64) {
        if tick % MAINTAIN_EVERY_TICKS == 0 {
            if let Some(cache) = lock(&self.opened).clone() {
                thread::spawn(move || cache.maintain());
            }
        }
    }
}
