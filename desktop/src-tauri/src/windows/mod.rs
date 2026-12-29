//! Janelas auxiliares da mesa: quem pode abrir, quais estão abertas e onde ficam. A página da janela principal continua dona do conteúdo.

pub mod layout;
pub mod persistence;

use std::{
    collections::hash_map::RandomState,
    hash::{BuildHasher, Hasher},
};

use serde::{Deserialize, Serialize};
use url::Url;

use crate::{contracts::Refusal, scope::AppScope};

pub const LABEL_PREFIX: &str = "auxiliar-";
pub const MAX_OPEN: usize = 12;
pub const TICKET_MS: u64 = 10_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Kind {
    Sheet,
    Journal,
    JournalItem,
    Preparation,
    Shield,
}

/// Identificadores montados pelo site: só o alfabeto deles, para nunca virarem caminho, rótulo ou texto.
pub fn valid_key(key: &str) -> bool {
    (1..=160).contains(&key.len()) && key.chars().all(|c| c.is_ascii_alphanumeric() || ":_-".contains(c))
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Entry {
    pub id: u32,
    pub kind: Kind,
    pub context: String,
    pub key: String,
}

impl Entry {
    pub fn label(&self) -> String {
        format!("{LABEL_PREFIX}{}", self.id)
    }
}

#[derive(Debug)]
struct Pending {
    ticket: String,
    entry: Entry,
    at: u64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Ticket {
    pub id: u32,
    pub ticket: String,
}

#[derive(Debug, Default)]
pub struct Registry {
    last: u32,
    pending: Vec<Pending>,
    open: Vec<Entry>,
}

impl Registry {
    /// Autoriza uma única abertura, por pouco tempo.
    pub fn prepare(&mut self, kind: Kind, context: &str, key: &str, now: u64) -> Result<Ticket, Refusal> {
        if !valid_key(context) || !valid_key(key) {
            return Err(Refusal::Invalid);
        }
        self.expire(now);
        let same = |entry: &Entry| entry.context == context && entry.key == key;
        if self.open.iter().any(same) || self.pending.iter().any(|pending| same(&pending.entry)) {
            return Err(Refusal::Stale);
        }
        if self.open.len() + self.pending.len() >= MAX_OPEN {
            return Err(Refusal::TooMany);
        }
        self.last += 1;
        let ticket = random();
        let entry = Entry { id: self.last, kind, context: context.to_owned(), key: key.to_owned() };
        self.pending.push(Pending { ticket: ticket.clone(), entry, at: now });
        Ok(Ticket { id: self.last, ticket })
    }

    /// Troca a autorização pela janela. Só o endereço da superfície, com um pedido válido e ainda não usado.
    pub fn claim(&mut self, scope: &AppScope, url: &Url, now: u64) -> Option<Entry> {
        self.expire(now);
        let ticket = surface_ticket(scope, url)?;
        let index = self.pending.iter().position(|pending| pending.ticket == ticket)?;
        let entry = self.pending.remove(index).entry;
        self.open.push(entry.clone());
        Some(entry)
    }

    fn expire(&mut self, now: u64) {
        self.pending.retain(|pending| now.saturating_sub(pending.at) < TICKET_MS);
    }

    pub fn get(&self, id: u32) -> Option<&Entry> {
        self.open.iter().find(|entry| entry.id == id)
    }

    pub fn open(&self) -> &[Entry] {
        &self.open
    }

    pub fn closed(&mut self, id: u32) -> Option<Entry> {
        let index = self.open.iter().position(|entry| entry.id == id)?;
        Some(self.open.remove(index))
    }

    /// A página principal saiu ou recarregou: o conteúdo das auxiliares foi com ela.
    pub fn orphan(&mut self) -> Vec<Entry> {
        self.pending.clear();
        std::mem::take(&mut self.open)
    }
}

/// O `RandomState` recebe do sistema uma semente aleatória.
fn random() -> String {
    let part = || RandomState::new().build_hasher().finish();
    format!("{:016x}{:016x}", part(), part())
}

/// Autorização levada pelo endereço da superfície; `None` para qualquer outro endereço.
pub fn surface_ticket(scope: &AppScope, url: &Url) -> Option<String> {
    let mut plain = url.clone();
    plain.set_query(None);
    if plain != scope.window_surface() {
        return None;
    }
    let mut pairs = url.query_pairs();
    let (name, ticket) = pairs.next()?;
    (name == "pedido" && !ticket.is_empty() && pairs.next().is_none()).then(|| ticket.into_owned())
}
