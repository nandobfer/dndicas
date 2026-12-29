//! Janelas auxiliares do WebView2. Dividem o processo e a sessão da principal, que preenche cada uma e atende o que se faz nelas.

use std::fs;

use serde::Serialize;
use tauri::{
    webview::{NewWindowFeatures, NewWindowResponse},
    AppHandle, Manager, PhysicalPosition, PhysicalSize, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent, Wry,
};

use dndicas_desktop::{
    contracts::{Refusal, MAIN_WINDOW},
    window::Area,
    windows::{
        layout::{capture, monitor_of, resolve, Frame, Monitor, MIN_HEIGHT, MIN_WIDTH},
        persistence::SavedWindow,
        surface_ticket, Control, Entry, Kind,
    },
};

use super::windows::{channel, lock, watch_auxiliary, Shell};

pub const LAYOUTS_FILE: &str = "janelas.json";
const MAX_TITLE: usize = 120;

#[derive(Serialize)]
struct Notice<'a> {
    #[serde(rename = "type")]
    kind: &'a str,
    id: Option<u32>,
}

/// Avisa a página principal; `id` é da auxiliar, ou nenhum para o aplicativo inteiro.
pub fn tell(app: &AppHandle, kind: &str, id: Option<u32>) {
    let Some(window) = app.get_webview_window(MAIN_WINDOW) else { return };
    if let Ok(detail) = serde_json::to_string(&Notice { kind, id }) {
        let _ = window.eval(format!("window.dispatchEvent(new CustomEvent('dndicas-desktop-window', {{ detail: {detail} }}))"));
    }
}

fn window_of(app: &AppHandle, entry: &Entry) -> Option<WebviewWindow> {
    app.get_webview_window(&entry.label())
}

pub fn all(app: &AppHandle) -> Vec<WebviewWindow> {
    app.webview_windows().into_iter().filter(|(label, _)| label != MAIN_WINDOW).map(|(_, window)| window).collect()
}

fn default_size(kind: Kind) -> (f64, f64) {
    match kind {
        Kind::Sheet => (1100.0, 820.0),
        Kind::Journal => (980.0, 760.0),
        Kind::Preparation => (820.0, 780.0),
        Kind::JournalItem => (620.0, 720.0),
        Kind::Shield => (520.0, 780.0),
    }
}

/// Resposta a `window.open` da página principal. Sem uma autorização válida, nada abre.
pub fn open(app: &AppHandle, url: &Url, features: NewWindowFeatures) -> NewWindowResponse<Wry> {
    let shell = app.state::<Shell>();
    if shell.updater.frozen() {
        return NewWindowResponse::Deny;
    }
    let Some(entry) = lock(&shell.registry).claim(&shell.scope, url, shell.now()) else { return NewWindowResponse::Deny };
    match build(app, &entry, features) {
        Ok(window) => {
            count(app);
            NewWindowResponse::Create { window }
        }
        Err(_) => {
            lock(&shell.registry).closed(entry.id);
            failed(app, entry.id);
            NewWindowResponse::Deny
        }
    }
}

fn build(app: &AppHandle, entry: &Entry, features: NewWindowFeatures) -> tauri::Result<WebviewWindow> {
    let blank: Url = "about:blank".parse().map_err(|_| tauri::Error::WindowNotFound)?;
    let (width, height) = default_size(entry.kind);
    let handle = app.clone();
    let window = WebviewWindowBuilder::new(app, entry.label(), WebviewUrl::External(blank))
        // Mesmo ambiente da principal: a mesma sessão, sem outro perfil nem outro login.
        .window_features(features)
        .title(channel().title())
        .inner_size(width, height)
        .min_inner_size(MIN_WIDTH, MIN_HEIGHT)
        .visible(false)
        .disable_drag_drop_handler()
        .zoom_hotkeys_enabled(true)
        // Só a superfície vazia. Links e formulários são tratados pela página principal.
        .on_navigation(move |url| url.as_str() == "about:blank" || surface_ticket(&handle.state::<Shell>().scope, url).is_some())
        .on_new_window(|_, _| NewWindowResponse::Deny)
        .on_document_title_changed(|window, title| {
            let title: String = title.chars().filter(|c| !c.is_control()).take(MAX_TITLE).collect();
            let _ = window.set_title(if title.is_empty() { channel().title() } else { &title });
        })
        .build()?;
    restore(app, &window, entry);
    if let Err(error) = watch_auxiliary(&window) {
        let _ = window.destroy();
        return Err(error);
    }
    let (handle, id) = (app.clone(), entry.id);
    window.on_window_event(move |event| match event {
        WindowEvent::Moved(_) | WindowEvent::Resized(_) => remember(&handle, id),
        WindowEvent::Focused(true) => bring(&handle, id),
        // Quem fecha é a página, depois de conferir o que não foi salvo.
        WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            if !handle.state::<Shell>().updater.frozen() {
                tell(&handle, "close", Some(id));
            }
        }
        WindowEvent::Destroyed => gone(&handle, id),
        _ => {}
    });
    Ok(window)
}

/// Uma abertura que falha conta uma vez, seja quem for que a percebeu.
fn failed(app: &AppHandle, id: u32) {
    let shell = app.state::<Shell>();
    let first = lock(&shell.registry).fail(id);
    if first {
        lock(&shell.diagnostics).window_failed();
    }
}

fn count(app: &AppHandle) {
    let shell = app.state::<Shell>();
    let open = lock(&shell.registry).count();
    lock(&shell.diagnostics).windows_open(open);
}

fn gone(app: &AppHandle, id: u32) {
    let known = lock(&app.state::<Shell>().registry).closed(id).is_some();
    count(app);
    if known {
        tell(app, "closed", Some(id));
        save(app);
    }
}

// --- Posição ---

fn monitors(window: &WebviewWindow) -> Vec<Monitor> {
    window
        .available_monitors()
        .unwrap_or_default()
        .iter()
        .map(|monitor| {
            let work = monitor.work_area();
            Monitor {
                name: monitor.name().cloned(),
                work: Area { x: work.position.x, y: work.position.y, width: work.size.width, height: work.size.height },
                scale: monitor.scale_factor(),
            }
        })
        .collect()
}

fn area(window: &WebviewWindow) -> Option<Area> {
    let (position, size) = (window.outer_position().ok()?, window.inner_size().ok()?);
    Some(Area { x: position.x, y: position.y, width: size.width, height: size.height })
}

/// Aplicada com a janela ainda escondida. As travas são soltas antes de mexer nela: mover dispara os próprios eventos.
fn restore(app: &AppHandle, window: &WebviewWindow, entry: &Entry) {
    let shell = app.state::<Shell>();
    let saved = lock(&shell.layouts).window(&entry.context, &entry.key).cloned();
    let placement = saved.as_ref().and_then(|saved| saved.placement.clone());
    if let Some(placement) = &placement {
        let frame = match (window.outer_size(), window.inner_size()) {
            (Ok(outer), Ok(inner)) => {
                Frame { width: outer.width.saturating_sub(inner.width), height: outer.height.saturating_sub(inner.height) }
            }
            _ => Frame::default(),
        };
        let main = app.get_webview_window(MAIN_WINDOW).and_then(|main| area(&main));
        if let Some(Area { x, y, width, height }) = resolve(placement, &monitors(window), main.as_ref(), frame) {
            // A posição vem antes: ao mudar de monitor, o Windows ajusta o tamanho à escala dele.
            let _ = window.set_position(PhysicalPosition::new(x, y));
            let _ = window.set_size(PhysicalSize::new(width, height));
            if placement.maximized {
                let _ = window.maximize();
            }
        }
    }
    let zoom = saved.and_then(|saved| saved.zoom);
    let window = SavedWindow { key: entry.key.clone(), kind: entry.kind, detached: true, zoom, placement };
    lock(&shell.layouts).keep(&entry.context, window);
    shell.changed();
}

fn remember(app: &AppHandle, id: u32) {
    let shell = app.state::<Shell>();
    let Some(entry) = lock(&shell.registry).get(id).cloned() else { return };
    let Some(window) = window_of(app, &entry) else { return };
    if window.is_minimized().unwrap_or(true) || !window.is_visible().unwrap_or(false) {
        return;
    }
    let maximized = window.is_maximized().unwrap_or(false);
    let Some(area) = area(&window) else { return };
    let screens = monitors(&window);
    let Some(now) = monitor_of(&area, &screens).map(|monitor| capture(area, maximized, monitor)) else { return };
    lock(&shell.layouts).change(&entry.context, &entry.key, |saved| match &mut saved.placement {
        // Maximizada no mesmo monitor, a medida normal continua valendo para quando ela for restaurada.
        Some(before) if maximized && before.work == now.work => before.maximized = true,
        placement => *placement = Some(now),
    });
    shell.changed();
}

/// A última em uso fica por último na lista, e volta por cima das outras.
fn bring(app: &AppHandle, id: u32) {
    let shell = app.state::<Shell>();
    let Some(entry) = lock(&shell.registry).get(id).cloned() else { return };
    let mut layouts = lock(&shell.layouts);
    if let Some(saved) = layouts.window(&entry.context, &entry.key).cloned() {
        layouts.keep(&entry.context, saved);
        drop(layouts);
        shell.changed();
    }
}

/// Acessório: sem gravação, a mesa continua e só a organização se perde.
pub fn save(app: &AppHandle) {
    let shell = app.state::<Shell>();
    if shell.take_changed() {
        let text = lock(&shell.layouts).write();
        let _ = fs::write(shell.folder.join(LAYOUTS_FILE), text);
    }
}

// --- Pedidos da página e fim ---

pub fn control(app: &AppHandle, id: u32, action: Control) -> Result<(), Refusal> {
    let shell = app.state::<Shell>();
    match action {
        Control::Failed => failed(app, id),
        Control::Close => lock(&shell.registry).discard(id),
        _ => {}
    }
    let entry = lock(&shell.registry).get(id).cloned().ok_or(Refusal::Stale)?;
    let window = window_of(app, &entry).ok_or(Refusal::Stale)?;
    let done = match action {
        Control::Ready => {
            let shown = window.show();
            if shown.is_ok() {
                let elapsed = lock(&shell.registry).ready(id, shell.now());
                if let Some(elapsed) = elapsed {
                    lock(&shell.diagnostics).window_opened(entry.restored, elapsed);
                }
            }
            shown
        }
        Control::Focus => window.unminimize().and_then(|()| window.set_focus()),
        Control::Close | Control::Failed => window.destroy(),
    };
    done.map_err(|_| Refusal::Failed)
}

/// A página que preenchia as auxiliares saiu, recarregou ou caiu.
pub fn orphan(app: &AppHandle) {
    let shell = app.state::<Shell>();
    lock(&shell.exit).page_gone();
    let entries = lock(&shell.registry).orphan();
    for window in entries.iter().filter_map(|entry| window_of(app, entry)) {
        let _ = window.destroy();
    }
    count(app);
    save(app);
}

pub fn tick(app: &AppHandle) {
    let shell = app.state::<Shell>();
    let abandoned = lock(&shell.registry).abandoned(shell.now());
    for entry in abandoned {
        failed(app, entry.id);
        match window_of(app, &entry) {
            Some(window) => {
                let _ = window.destroy();
            }
            None => gone(app, entry.id),
        }
    }
    save(app);
}
