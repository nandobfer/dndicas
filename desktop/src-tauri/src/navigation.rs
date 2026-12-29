//! O que a janela pode carregar, o que vai para o navegador padrão e quem pode pedir permissões do aparelho.

use std::collections::VecDeque;

use url::{Host, Url};

use crate::scope::AppScope;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Destination {
    Site,
    /// Tela local de inicialização e recuperação.
    Bootstrap,
    Blocked,
}

pub fn classify(scope: &AppScope, url: &Url) -> Destination {
    if scope.contains(url) {
        return Destination::Site;
    }
    // O WebView2 serve os arquivos locais por `http://tauri.localhost`; nas outras plataformas o esquema é próprio.
    let local = match url.scheme() {
        "http" => url.host_str() == Some("tauri.localhost") && url.port().is_none(),
        "tauri" => url.host_str() == Some("localhost"),
        _ => false,
    };
    if local {
        Destination::Bootstrap
    } else {
        Destination::Blocked
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LinkRefusal {
    Invalid,
    Scheme,
    Credentials,
    Host,
    Lookalike,
}

fn private_name(domain: &str) -> bool {
    let domain = domain.trim_end_matches('.');
    let last = domain.rsplit('.').next().unwrap_or_default();
    !domain.contains('.') || ["localhost", "local", "internal", "intranet", "lan", "home", "corp", "arpa"].contains(&last)
}

/// Link que pode sair para o navegador padrão: HTTPS público. O próprio site também sai (nova aba).
pub fn external_link(scope: &AppScope, raw: &str) -> Result<Url, LinkRefusal> {
    if raw.len() > 4096 || raw.chars().any(char::is_control) {
        return Err(LinkRefusal::Invalid);
    }
    let url = Url::parse(raw).map_err(|_| LinkRefusal::Invalid)?;
    if url.scheme() != "https" {
        return Err(LinkRefusal::Scheme);
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err(LinkRefusal::Credentials);
    }
    if scope.contains(&url) {
        return Ok(url);
    }
    let Some(Host::Domain(domain)) = url.host() else { return Err(LinkRefusal::Host) };
    if private_name(domain) || url.port().is_some() {
        return Err(LinkRefusal::Host);
    }
    // `dndicas.com.br.exemplo.com` e `dndicas.com.br-login.com` imitam o site; `ajuda.dndicas.com.br` é dele.
    let own = domain == scope.host() || domain.ends_with(&format!(".{}", scope.host()));
    if !own && domain.contains(scope.host()) {
        return Err(LinkRefusal::Lookalike);
    }
    Ok(url)
}

/// Limita as aberturas no navegador: uma página comprometida não consegue abrir abas em série.
#[derive(Debug, Default)]
pub struct LinkGate {
    recent: VecDeque<u64>,
}

impl LinkGate {
    pub const LIMIT: usize = 4;
    pub const WINDOW_MS: u64 = 10_000;

    pub fn allow(&mut self, now: u64) -> bool {
        while self.recent.front().is_some_and(|at| now.saturating_sub(*at) >= Self::WINDOW_MS) {
            self.recent.pop_front();
        }
        if self.recent.len() >= Self::LIMIT {
            return false;
        }
        self.recent.push_back(now);
        true
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Permission {
    /// Câmera ou microfone.
    Media,
    Clipboard,
    /// Reprodução automática e downloads em sequência.
    Playback,
    Other,
}

/// `true`: o WebView2 segue com o pedido dele à pessoa. `false`: negado sem perguntar.
pub fn may_ask(scope: &AppScope, requester: &str, permission: Permission) -> bool {
    permission != Permission::Other && Url::parse(requester).is_ok_and(|url| scope.home().origin() == url.origin())
}
