//! Contrato entre o site e esta instalação. A versão é independente da do aplicativo e do ABI do Meridiano.

use serde::{Deserialize, Serialize};
use url::Url;

use crate::{
    navigation::{classify, Destination},
    scope::AppScope,
    update::channel::Channel,
};

pub const CONTRACT_VERSION: u32 = 1;
pub const MAIN_WINDOW: &str = "main";
/// Uma por permissão liberada ao site em `permissions/desktop.toml`.
pub const CAPABILITIES: [&str; 9] = [
    "desktop.info",
    "desktop.externalAuth",
    "desktop.externalLinks",
    "desktop.diagnostics",
    "desktop.updates",
    "desktop.windows",
    "desktop.audio",
    "desktop.mapCache",
    "desktop.nativeEngine",
];

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopInfo {
    pub contract: u32,
    pub version: String,
    pub platform: &'static str,
    pub arch: &'static str,
    pub channel: &'static str,
    pub capabilities: [&'static str; 9],
}

impl DesktopInfo {
    pub fn current(channel: Channel, version: String) -> Self {
        Self {
            contract: CONTRACT_VERSION,
            version,
            platform: std::env::consts::OS,
            arch: std::env::consts::ARCH,
            channel: channel.code(),
            capabilities: CAPABILITIES,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case", tag = "code")]
pub enum Refusal {
    /// A janela ou a página não pode usar este comando.
    Forbidden,
    /// Argumento fora do contrato.
    Invalid,
    /// Pedido desconhecido, trocado ou vencido, ou que não vale no estado atual.
    Stale,
    TooMany,
    /// Outro programa já usa a combinação.
    Conflict,
    /// O sistema não concluiu a operação.
    Failed,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Caller {
    Site,
    Bootstrap,
}

/// Segunda barreira, além das permissões do Tauri: confere a janela e a página no momento da chamada.
pub fn authorize(scope: &AppScope, window: &str, page: &Url, caller: Caller) -> Result<(), Refusal> {
    let expected = match caller {
        Caller::Site => Destination::Site,
        Caller::Bootstrap => Destination::Bootstrap,
    };
    if window == MAIN_WINDOW && classify(scope, page) == expected {
        Ok(())
    } else {
        Err(Refusal::Forbidden)
    }
}

/// Acontecimentos que só a página conhece e que o diagnóstico conta durante a vida do processo.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Signal {
    AuthStarted,
    AuthCompleted,
    AuthCancelled,
    AuthFailedStart,
    AuthFailedApproval,
    AuthFailedExchange,
    TableUsable,
    ConnectionLost,
    ConnectionRestored,
    ConnectionFailed,
    /// A organização salva pedia uma janela que a página não chegou a abrir.
    WindowRefused,
}
