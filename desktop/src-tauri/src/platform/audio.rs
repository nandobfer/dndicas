//! Atalho global da fala. Todo registro acontece na thread da janela, a mesma do Windows para os atalhos: os pedidos ficam em fila e
//! a trava do estado nunca espera por essa thread.

use std::{sync::mpsc, thread, time::Duration};

use tauri::{AppHandle, Manager};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
use windows::Win32::UI::{
    Input::KeyboardAndMouse::{GetAsyncKeyState, VK_CONTROL, VK_MENU, VK_SHIFT},
    WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId},
};

use dndicas_desktop::{
    audio::{AudioStatus, Hold, Keys, Modifier, Notice, Shortcut},
    contracts::{Refusal, MAIN_WINDOW},
};

use super::windows::{lock, Shell};

const MODIFIERS_EVERY: Duration = Duration::from_millis(20);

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
    let Some(notice) = lock(&app.state::<Shell>().audio).changed(id, held) else { return };
    tell(app, notice);
    if held {
        let app = app.clone();
        thread::spawn(move || watch_modifiers(&app, notice));
    }
}

/// Vive só enquanto a pressão durar.
fn watch_modifiers(app: &AppHandle, press: Notice) {
    loop {
        let hold = lock(&app.state::<Shell>().audio).check(press, down);
        match hold {
            Hold::Held => thread::sleep(MODIFIERS_EVERY),
            Hold::Released(notice) => return tell(app, notice),
            Hold::Over => return,
        }
    }
}

fn down(modifier: Modifier) -> bool {
    let key = match modifier {
        Modifier::Ctrl => VK_CONTROL,
        Modifier::Alt => VK_MENU,
        Modifier::Shift => VK_SHIFT,
    };
    // O bit mais alto diz que a tecla está apertada agora.
    unsafe { GetAsyncKeyState(i32::from(key.0)) < 0 }
}

fn tell(app: &AppHandle, notice: Notice) {
    let Ok(detail) = serde_json::to_string(&notice) else { return };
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
