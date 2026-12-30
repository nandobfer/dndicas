//! Contagem local do cache (`desktop.cache`). Só quantidades e bytes: nada diz de quem é nem o que é um arquivo.

use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Discard {
    Replaced,
    Space,
    Expired,
    Corrupt,
    /// Conta, acesso ou campanha que não vale mais.
    Revoked,
    Cleared,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Fault {
    Read,
    Write,
    Integrity,
    /// Sem espaço seguro, ou sem saber quanto há.
    Space,
    Index,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Discards {
    pub replaced: u32,
    pub space: u32,
    pub expired: u32,
    pub corrupt: u32,
    pub revoked: u32,
    pub cleared: u32,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Faults {
    pub read: u32,
    pub write: u32,
    pub integrity: u32,
    pub space: u32,
    pub index: u32,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Counts {
    pub discards: Discards,
    pub faults: Faults,
    /// Gravações que terminaram depois de uma limpeza ou troca de acesso e não valeram.
    pub late: u32,
}

impl Counts {
    pub fn discard(&mut self, reason: Discard) {
        let Discards { replaced, space, expired, corrupt, revoked, cleared } = &mut self.discards;
        let slot = match reason {
            Discard::Replaced => replaced,
            Discard::Space => space,
            Discard::Expired => expired,
            Discard::Corrupt => corrupt,
            Discard::Revoked => revoked,
            Discard::Cleared => cleared,
        };
        *slot = slot.saturating_add(1);
    }

    pub fn fault(&mut self, fault: Fault) {
        let Faults { read, write, integrity, space, index } = &mut self.faults;
        let slot = match fault {
            Fault::Read => read,
            Fault::Write => write,
            Fault::Integrity => integrity,
            Fault::Space => space,
            Fault::Index => index,
        };
        *slot = slot.saturating_add(1);
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    /// `false`: o índice não pôde ser gravado, e nada é guardado nem aproveitado até isso voltar.
    pub available: bool,
    pub bytes: u64,
    /// `None`: o sistema não informou o espaço livre, e nada novo é guardado.
    pub limit: Option<u64>,
    pub files: u32,
    /// Arquivos já invalidados que o sistema ainda não deixou apagar.
    pub pending: u32,
    pub discards: Discards,
    pub faults: Faults,
    pub late: u32,
}
