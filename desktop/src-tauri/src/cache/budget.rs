//! Quanto disco o cache pode ocupar e quem sai primeiro. Valores iniciais, a calibrar com medições no Windows.

use super::{diagnostics::Discard, index::Entry};

/// Sempre livre para o sistema.
pub const RESERVE: u64 = 2 * 1024 * 1024 * 1024;
/// Parte do espaço disponível (livre mais o que o cache já ocupa).
pub const SHARE: u64 = 20;
pub const CEILING: u64 = 2 * 1024 * 1024 * 1024;
pub const MAX_ENTRIES: usize = 500;
/// Sem uso por este tempo, sai.
pub const MAX_IDLE_MS: u64 = 90 * 24 * 60 * 60 * 1000;

pub fn limit(free: u64, used: u64) -> u64 {
    let available = free.saturating_add(used);
    (available / SHARE).min(available.saturating_sub(RESERVE)).min(CEILING)
}

/// Arquivos a remover para caberem mais `needed` bytes em `coming` arquivos, os vencidos antes e depois os parados há mais tempo.
pub fn excess(entries: &[Entry], limit: u64, needed: u64, coming: usize, now: u64) -> Vec<(String, Discard)> {
    let mut order: Vec<&Entry> = entries.iter().collect();
    order.sort_by_key(|entry| entry.used);
    let mut used = needed.saturating_add(entries.iter().map(|entry| entry.bytes).sum());
    let mut count = entries.len() + coming;
    let mut leaving = Vec::new();
    for entry in order {
        let expired = now.saturating_sub(entry.used) > MAX_IDLE_MS;
        if !expired && used <= limit && count <= MAX_ENTRIES {
            break;
        }
        used -= entry.bytes;
        count -= 1;
        leaving.push((entry.file.clone(), if expired { Discard::Expired } else { Discard::Space }));
    }
    leaving
}
