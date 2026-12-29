//! Cache local dos mapas publicados (DND-202). Guarda só arquivos cifrados: a chave de cada um vem do servidor, depois de ele conferir
//! o acesso, e nunca é gravada. Uma cópia desta pasta não abre mapa nenhum, e o que está aqui nunca vale sem a confirmação do servidor.

pub mod budget;
pub mod diagnostics;
pub mod index;
pub mod store;

use std::path::{Path, PathBuf};

use aes_gcm::aead::{rand_core::RngCore, OsRng};
use base64::{engine::general_purpose::STANDARD, Engine};
use serde::Deserialize;
use sha2::{Digest, Sha256};

use crate::scope::AppScope;

/// Acima do limite de envio de um mapa: só barra pedido sem sentido.
pub const MAX_FILE: u64 = 64 * 1024 * 1024;
const ROOT: &str = "mapas";

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|byte| format!("{byte:02x}")).collect()
}

fn random_name() -> String {
    let mut bytes = [0; 16];
    OsRng.fill_bytes(&mut bytes);
    hex(&bytes)
}

fn is_name(text: &str) -> bool {
    text.len() == 32 && text.bytes().all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f'))
}

/// A pasta já é do canal. Cada endereço de site tem a sua dentro dela.
pub fn folder(base: &Path, scope: &AppScope) -> PathBuf {
    base.join(ROOT).join(&hex(&Sha256::digest(scope.home().as_str()))[..32])
}

/// Onde um arquivo vale: conta, campanha, acesso atual nela e o lugar do arquivo (cena e tipo). No disco vira resumo.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Address {
    pub account: String,
    pub campaign: String,
    pub access: String,
    pub slot: String,
}

fn is_id(text: &str) -> bool {
    (1..=160).contains(&text.len()) && text.bytes().all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b':' | b'.' | b'_' | b'-'))
}

impl Address {
    pub fn valid(&self) -> bool {
        [&self.account, &self.campaign, &self.access, &self.slot].into_iter().all(|text| is_id(text))
    }
}

/// `ETag` do arquivo, exatamente como o servidor o mandou.
pub fn is_tag(text: &str) -> bool {
    (1..=200).contains(&text.len()) && text.bytes().all(|byte| byte.is_ascii_graphic())
}

/// Vive só durante uma leitura ou gravação.
pub struct Key([u8; 32]);

impl Key {
    pub fn parse(text: &str) -> Option<Self> {
        STANDARD.decode(text).ok()?.try_into().ok().map(Self)
    }
}

impl Drop for Key {
    fn drop(&mut self) {
        zeroize::Zeroize::zeroize(&mut self.0);
    }
}

/// O que acompanha os bytes de uma gravação.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Header {
    pub at: Address,
    pub tag: String,
    pub key: String,
    /// A de `find`, antes de pedir o arquivo ao servidor.
    pub generation: u64,
}

/// O que deixa de valer.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "kebab-case", tag = "kind", deny_unknown_fields)]
pub enum Target {
    /// Um arquivo que o servidor não deixa mais guardar.
    Slot { account: String, campaign: String, slot: String },
    /// Acesso perdido ou saída da campanha, em qualquer conta.
    Campaign { campaign: String },
    /// Tudo o que não é desta conta.
    Others { account: String },
}

impl Target {
    pub fn valid(&self) -> bool {
        match self {
            Self::Slot { account, campaign, slot } => is_id(account) && is_id(campaign) && is_id(slot),
            Self::Campaign { campaign } => is_id(campaign),
            Self::Others { account } => is_id(account),
        }
    }
}
