//! Carregamento do site, recuperação de falhas e posição da janela, sem dependência do WebView2.

use serde::{Deserialize, Serialize};
use url::Url;

/// Espera pela primeira resposta do site antes de oferecer nova tentativa.
pub const LOAD_TIMEOUT_MS: u64 = 25_000;
/// O site usa recursos de CSS e JavaScript a partir desta versão do WebView2.
pub const MIN_WEBVIEW: u32 = 111;

pub fn webview_supported(version: &str) -> bool {
    version.split('.').next().and_then(|major| major.parse::<u32>().ok()).is_some_and(|major| major >= MIN_WEBVIEW)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Failure {
    /// Sem resposta: rede, DNS, certificado ou servidor fora do ar.
    Network,
    /// O servidor respondeu que está indisponível.
    Unavailable,
    Timeout,
    /// O processo da página parou.
    Crash,
}

impl Failure {
    pub fn code(self) -> &'static str {
        match self {
            Failure::Network => "rede",
            Failure::Unavailable => "indisponivel",
            Failure::Timeout => "tempo",
            Failure::Crash => "falha",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Outcome {
    Loaded,
    /// Navegação cancelada.
    Dropped,
    /// Conexão interrompida. Também é o fim de um endereço que virou download.
    Aborted,
    Failed(Failure),
}

/// `COREWEBVIEW2_WEB_ERROR_STATUS`: conexão interrompida e operação cancelada.
const ABORTED: i32 = 9;
const CANCELED: i32 = 14;

/// Prazo para o aviso de download chegar, antes ou depois do fim da navegação.
pub const DOWNLOAD_GRACE_MS: u64 = 2_000;

/// O WebView2 também marca 4xx como falha, mas nesses casos o site respondeu com a página de erro dele.
pub fn load_outcome(success: bool, http_status: i32, error: i32) -> Outcome {
    match http_status {
        502..=504 | 520..=530 => Outcome::Failed(Failure::Unavailable),
        1.. => Outcome::Loaded,
        _ if success => Outcome::Loaded,
        _ if error == ABORTED => Outcome::Aborted,
        _ if error == CANCELED => Outcome::Dropped,
        _ => Outcome::Failed(Failure::Network),
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Page {
    Bootstrap,
    Site,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Action {
    None,
    OpenSite,
    /// Só vale enquanto [`LoadState::still_applies`] confirmar o `step`: a decisão pode ser aplicada depois, em outra thread.
    ShowFailure {
        failure: Failure,
        step: u64,
    },
    /// O site está na tela.
    Ready,
}

#[derive(Debug)]
pub struct LoadState {
    shown: Page,
    target: Page,
    /// Espera da primeira resposta do site, a partir da tela local.
    waiting: Option<u64>,
    /// A tela local está mostrando uma falha e aguarda a pessoa.
    failed: bool,
    last: Option<Url>,
    /// Navegação atual no WebView2. O fim de outra, já substituída ou bloqueada, não diz nada sobre a página.
    navigation: Option<u64>,
    /// Conexão interrompida que ainda pode ser um download.
    aborted: Option<u64>,
    /// Último download do endereço atual.
    download: Option<u64>,
    /// Avança quando uma navegação começa ou o site aparece. Não é o número do WebView2 porque esse só chega depois do início.
    step: u64,
}

impl Default for LoadState {
    fn default() -> Self {
        Self {
            shown: Page::Bootstrap,
            target: Page::Bootstrap,
            waiting: None,
            failed: false,
            last: None,
            navigation: None,
            aborted: None,
            download: None,
            step: 0,
        }
    }
}

impl LoadState {
    /// Navegação autorizada começou.
    pub fn started(&mut self, target: Page, url: &Url, now: u64) {
        self.step += 1;
        self.target = target;
        self.aborted = None;
        self.download = None;
        if target == Page::Site {
            self.last = Some(url.clone());
            self.failed = false;
            if self.shown == Page::Bootstrap {
                self.waiting = Some(now);
            }
        }
    }

    /// Número que o WebView2 deu à navegação que acabou de começar.
    pub fn identified(&mut self, navigation: u64) {
        self.navigation = Some(navigation);
    }

    /// Um download começou. Só conta o do endereço que a janela tentava abrir.
    pub fn downloading(&mut self, url: &Url, now: u64) {
        if self.last.as_ref() == Some(url) && self.aborted.take().is_none() {
            self.download = Some(now);
        }
    }

    /// O conteúdo começou a aparecer. Dali em diante, a demora dos recursos não conta como falha.
    pub fn committed(&mut self, page: Page) {
        self.shown = page;
        if page == Page::Site {
            self.step += 1;
            self.waiting = None;
        }
    }

    pub fn completed(&mut self, navigation: u64, outcome: Outcome, now: u64) -> Action {
        if self.navigation.is_some_and(|current| current != navigation) {
            return Action::None;
        }
        match (self.target, outcome) {
            (Page::Bootstrap, Outcome::Loaded) if !self.failed => Action::OpenSite,
            (Page::Bootstrap, _) => Action::None,
            (Page::Site, Outcome::Loaded) => {
                self.waiting = None;
                Action::Ready
            }
            (Page::Site, Outcome::Dropped) => Action::None,
            (Page::Site, Outcome::Aborted) => {
                let downloaded = self.download.take().is_some_and(|at| now.saturating_sub(at) < DOWNLOAD_GRACE_MS);
                self.aborted = (!downloaded).then_some(now);
                Action::None
            }
            (Page::Site, Outcome::Failed(failure)) => self.fail(failure),
        }
    }

    pub fn crashed(&mut self) -> Action {
        self.fail(Failure::Crash)
    }

    pub fn tick(&mut self, now: u64) -> Action {
        if self.aborted.is_some_and(|since| now.saturating_sub(since) >= DOWNLOAD_GRACE_MS) {
            return self.fail(Failure::Network);
        }
        match self.waiting {
            Some(since) if now.saturating_sub(since) >= LOAD_TIMEOUT_MS => self.fail(Failure::Timeout),
            _ => Action::None,
        }
    }

    fn fail(&mut self, failure: Failure) -> Action {
        self.waiting = None;
        self.aborted = None;
        self.failed = true;
        Action::ShowFailure { failure, step: self.step }
    }

    /// `false` quando outra navegação começou, ou o site apareceu, depois da decisão de mostrar a falha.
    pub fn still_applies(&self, step: u64) -> bool {
        self.step == step
    }

    /// Volta ao endereço em que a pessoa estava, inclusive campanha e mesa.
    pub fn retry(&self, home: Url) -> Url {
        self.last.clone().unwrap_or(home)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Area {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

impl Area {
    pub(crate) fn overlap(&self, other: &Area) -> i64 {
        let side = |a: i32, a_len: u32, b: i32, b_len: u32| {
            (i64::from(a) + i64::from(a_len)).min(i64::from(b) + i64::from(b_len)) - i64::from(a.max(b))
        };
        side(self.x, self.width, other.x, other.width).max(0) * side(self.y, self.height, other.y, other.height).max(0)
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub struct Placement {
    pub area: Area,
    pub maximized: bool,
}

const MIN_WIDTH: u32 = 480;
const MIN_HEIGHT: u32 = 360;

/// Traz a janela salva para dentro de uma tela ligada agora. `None` sem telas conhecidas ou com medida corrompida.
pub fn fit(saved: Placement, screens: &[Area]) -> Option<Placement> {
    let area = saved.area;
    if area.width < MIN_WIDTH || area.height < MIN_HEIGHT {
        return None;
    }
    let screen = screens.iter().filter(|screen| screen.width > 0 && screen.height > 0).max_by_key(|screen| area.overlap(screen))?;
    let width = area.width.min(screen.width);
    let height = area.height.min(screen.height);
    let inside = |at: i32, length: u32, start: i32, available: u32| at.clamp(start, start + (available - length) as i32);
    let (x, y) = if area.overlap(screen) > 0 {
        (inside(area.x, width, screen.x, screen.width), inside(area.y, height, screen.y, screen.height))
    } else {
        (screen.x + ((screen.width - width) / 2) as i32, screen.y + ((screen.height - height) / 2) as i32)
    };
    Some(Placement { area: Area { x, y, width, height }, maximized: saved.maximized })
}

pub fn read_placement(text: &str) -> Option<Placement> {
    serde_json::from_str(text).ok()
}
