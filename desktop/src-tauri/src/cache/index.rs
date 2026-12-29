//! Índice do cache. Conta, campanha, acesso e cena ficam só como resumo, com um sal próprio desta instalação.

use std::{collections::HashSet, fs, io, path::Path};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};

use super::{hex, is_name, is_tag, random_name, Address, MAX_FILE};

/// Muda quando o formato do índice ou dos arquivos muda: o que é de outra versão é descartado.
pub const VERSION: u32 = 1;
pub const INDEX_FILE: &str = "indice.json";
const INDEX_TEMP: &str = "indice.parte";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Entry {
    pub file: String,
    pub account: String,
    pub campaign: String,
    pub access: String,
    pub slot: String,
    pub tag: String,
    /// No disco, já cifrado.
    pub bytes: u64,
    pub used: u64,
}

/// `Address` como fica no disco.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Place {
    pub account: String,
    pub campaign: String,
    pub access: String,
    pub slot: String,
}

impl Entry {
    pub fn at(&self, place: &Place) -> bool {
        self.access == place.access && self.same_slot(place)
    }

    pub fn same_slot(&self, place: &Place) -> bool {
        self.account == place.account && self.campaign == place.campaign && self.slot == place.slot
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Index {
    version: u32,
    salt: String,
    pub entries: Vec<Entry>,
}

impl Default for Index {
    fn default() -> Self {
        Self { version: VERSION, salt: random_name(), entries: Vec::new() }
    }
}

impl Index {
    /// `None`: não serve inteiro. Os nomes viram caminho, então nenhum fora do formato passa.
    pub fn read(text: &str) -> Option<Self> {
        let index: Self = serde_json::from_str(text).ok()?;
        let mut names = HashSet::new();
        let sound = |entry: &Entry| {
            is_name(&entry.file)
                && [&entry.account, &entry.campaign, &entry.access, &entry.slot].into_iter().all(|hash| is_name(hash))
                && is_tag(&entry.tag)
                && entry.bytes <= MAX_FILE + 64
        };
        let valid = index.version == VERSION
            && is_name(&index.salt)
            && index.entries.iter().all(|entry| sound(entry) && names.insert(entry.file.as_str()));
        valid.then_some(index)
    }

    pub fn save(&self, folder: &Path) -> io::Result<()> {
        let temp = folder.join(INDEX_TEMP);
        fs::write(&temp, serde_json::to_vec(self)?)?;
        fs::rename(temp, folder.join(INDEX_FILE))
    }

    pub fn hash(&self, field: &str, value: &str) -> String {
        let mut digest = Sha256::new();
        for part in [&self.salt, field, value] {
            digest.update((part.len() as u64).to_le_bytes());
            digest.update(part);
        }
        hex(&digest.finalize())[..32].to_owned()
    }

    pub fn place(&self, at: &Address) -> Place {
        Place {
            account: self.hash("account", &at.account),
            campaign: self.hash("campaign", &at.campaign),
            access: self.hash("access", &at.access),
            slot: self.hash("slot", &at.slot),
        }
    }

    pub fn bytes(&self) -> u64 {
        self.entries.iter().map(|entry| entry.bytes).sum()
    }
}
