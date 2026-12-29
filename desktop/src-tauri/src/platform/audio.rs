//! Atalho global da fala. Todo registro acontece na thread da janela, a mesma do Windows para os atalhos: os pedidos ficam em fila e
//! a trava do estado nunca espera por essa thread.

use std::sync::mpsc;

use tauri::{AppHandle, Manager};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId};

use dndicas_desktop::{
    audio::{AudioStatus, Keys, Shortcut},
    contracts::{Refusal, MAIN_WINDOW},
};

use super::windows::{lock, Shell};

struct Plugin<'a>(&'a AppHandle);

impl Keys for Plugin<'_> {
    fn register(&mut self, shortcut: &Shortcut, id: u32) -> Result<(), Refusal> {
        self.0
            .global_shortcut()
            .on_shortcut(shortcut.as_str(), move |app, _, event| changed(app, id, event.state == ShortcutState::Pressed))
            // O plugin entrega só o texto do erro.
            .map_err(|error| if error.to_string().contains("already registered") { Refusal::Conflict } else { Refusal::Failed })
    }

    fn unregister(&mut self, shortcut: &Shortcut) -> bool {
        self.0.global_shortcut().unregister(shortcut.as_str()).is_ok()
    }
}

/// A soltura chega por uma thread do plugin; a ordem para a página vem da sequência.
fn changed(app: &AppHandle, id: u32, held: bool) {
    let notice = lock(&app.state::<Shell>().audio).changed(id, held);
    let Some(detail) = notice.and_then(|notice| serde_json::to_string(&notice).ok()) else { return };
    if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
        let _ = window.eval(format!("window.dispatchEvent(new CustomEvent('dndicas-desktop-audio', {{ detail: {detail} }}))"));
    }
}

fn on_main<T: Send + 'static>(app: &AppHandle, task: impl FnOnce(&AppHandle) -> Result<T, Refusal> + Send + 'static) -> Result<T, Refusal> {
    let (sender, receiver) = mpsc::channel();
    let handle = app.clone();
    app.run_on_main_thread(move || {
        let _ = sender.send(task(&handle));
    })
    .map_err(|_| Refusal::Failed)?;
    receiver.recv().map_err(|_| Refusal::Failed)?
}

pub fn register(app: &AppHandle, shortcut: &str) -> Result<u32, Refusal> {
    let shell = app.state::<Shell>();
    let page = lock(&shell.audio).page();
    let result = Shortcut::parse(shortcut).and_then(|shortcut| {
        on_main(app, move |app| {
            let shell = app.state::<Shell>();
            if shell.updater.frozen() {
                return Err(Refusal::Stale);
            }
            let registered = lock(&shell.audio).register(&mut Plugin(app), page, shortcut);
            registered
        })
    });
    if let Err(refusal) = result {
        lock(&shell.diagnostics).shortcut_refused(refusal);
    }
    result
}

pub fn unregister(app: &AppHandle, id: u32) -> Result<(), Refusal> {
    on_main(app, move |app| {
        let shell = app.state::<Shell>();
        let released = lock(&shell.audio).unregister(&mut Plugin(app), id);
        released
    })
}

/// A página que falava saiu, recarregou ou caiu. Chamado na thread da janela.
pub fn page_gone(app: &AppHandle) {
    lock(&app.state::<Shell>().audio).page_gone(&mut Plugin(app));
}

pub fn status(app: &AppHandle) -> AudioStatus {
    lock(&app.state::<Shell>().audio).status(foreground())
}

fn foreground() -> bool {
    let mut process = 0;
    unsafe { GetWindowThreadProcessId(GetForegroundWindow(), Some(&raw mut process)) };
    process == std::process::id()
}
