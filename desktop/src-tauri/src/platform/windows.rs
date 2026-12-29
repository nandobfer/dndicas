//! Cola com o Tauri, o WebView2 e o Windows. As decisões ficam nos módulos puros.

use std::{
    fs,
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex, MutexGuard, PoisonError,
    },
    thread,
    time::{Duration, Instant},
};

use tauri::{
    ipc::{CapabilityBuilder, InvokeBody, Request as IpcRequest, Response as IpcResponse},
    webview::{NewWindowResponse, PageLoadEvent},
    AppHandle, Manager, PhysicalPosition, PhysicalSize, State, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent,
};
use webview2_com::{
    take_pwstr, DownloadStartingEventHandler, GetNonDefaultPermissionSettingsCompletedHandler,
    Microsoft::Web::WebView2::Win32::{
        ICoreWebView2, ICoreWebView2Environment, ICoreWebView2Environment8, ICoreWebView2NavigationCompletedEventArgs2,
        ICoreWebView2PermissionSettingCollectionView, ICoreWebView2Profile4, ICoreWebView2_13, ICoreWebView2_4,
        COREWEBVIEW2_PERMISSION_KIND, COREWEBVIEW2_PERMISSION_KIND_AUTOPLAY, COREWEBVIEW2_PERMISSION_KIND_CAMERA,
        COREWEBVIEW2_PERMISSION_KIND_CLIPBOARD_READ, COREWEBVIEW2_PERMISSION_KIND_MICROPHONE,
        COREWEBVIEW2_PERMISSION_KIND_MULTIPLE_AUTOMATIC_DOWNLOADS, COREWEBVIEW2_PERMISSION_STATE, COREWEBVIEW2_PERMISSION_STATE_DEFAULT,
        COREWEBVIEW2_PERMISSION_STATE_DENY, COREWEBVIEW2_PROCESS_FAILED_KIND, COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED,
        COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED, COREWEBVIEW2_WEB_ERROR_STATUS,
    },
    NavigationCompletedEventHandler, NavigationStartingEventHandler, PermissionRequestedEventHandler, ProcessFailedEventHandler,
    SetPermissionStateCompletedHandler,
};
use windows::{
    core::{Interface, BOOL, HSTRING, PWSTR},
    Win32::{
        Foundation::CloseHandle,
        System::{
            ProcessStatus::{GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS_EX},
            Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION, PROCESS_VM_READ},
        },
        UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR, MB_OK},
    },
};

use dndicas_desktop::{
    audio::{Audio, AudioStatus},
    auth::ExternalAuth,
    cache::{diagnostics::Status as CacheStatus, store::Found, Address, Header, Target},
    contracts::{authorize, Caller, DesktopInfo, Refusal, Signal, CONTRACT_VERSION, MAIN_WINDOW},
    diagnostics::{Diagnostics, Report, Sample},
    native_engine::{self, MapPlan, MapView},
    navigation::{classify, external_link, may_ask, Destination, LinkGate, Permission},
    scope::AppScope,
    update::{activity::Hold, channel::Channel, install::Mode, Request, Status},
    window::{fit, load_outcome, read_placement, webview_supported, Action, Area, Failure, LoadState, Page, Placement},
    windows::{
        exit::{Decision, ExitGate, Next},
        persistence::{Layouts, SavedWindow, ZOOM},
        Control, Kind, Registry, Ticket,
    },
};

use super::{
    audio, auxiliary,
    cache::Cache,
    updater::{self, Updater},
};

const WEBVIEW_MISSING: &str = "O Dndicas Desktop precisa do Microsoft Edge WebView2 atualizado.\n\nInstale ou atualize o \"WebView2 Runtime\" pelo site da Microsoft e abra o aplicativo de novo.";
const WEBVIEW_CLOSED: &str = "O WebView2 foi encerrado e o Dndicas Desktop precisa fechar. Abra o aplicativo de novo.";
const START_FAILED: &str =
    "Não foi possível iniciar o Dndicas Desktop. Feche outras cópias do aplicativo e tente de novo. Se continuar, reinstale-o.";
const PLACEMENT_FILE: &str = "janela.json";
const DENIALS_EVERY_TICKS: u64 = 5;
const LAUNCHES_FILE: &str = "aberturas.txt";

pub struct Shell {
    pub scope: AppScope,
    since: Instant,
    pub folder: PathBuf,
    load: Mutex<LoadState>,
    auth: Mutex<ExternalAuth>,
    links: Mutex<LinkGate>,
    pub diagnostics: Mutex<Diagnostics>,
    pub registry: Mutex<Registry>,
    pub layouts: Mutex<Layouts>,
    pub exit: Mutex<ExitGate>,
    pub audio: Mutex<Audio>,
    /// A organização das auxiliares mudou desde a última gravação.
    layouts_changed: AtomicBool,
    placement: Mutex<Option<Placement>>,
    pub updater: Updater,
    pub cache: Cache,
}

impl Shell {
    pub fn now(&self) -> u64 {
        self.since.elapsed().as_millis() as u64
    }

    pub fn changed(&self) {
        self.layouts_changed.store(true, Ordering::SeqCst);
    }

    pub fn take_changed(&self) -> bool {
        self.layouts_changed.swap(false, Ordering::SeqCst)
    }
}

/// Um pânico em outro ponto não deve derrubar a janela inteira.
pub fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// `build.rs` já recusou qualquer outro valor.
pub fn channel() -> Channel {
    Channel::parse(env!("DNDICAS_DESKTOP_CHANNEL")).unwrap_or(Channel::Test)
}

fn alert(message: &str) {
    unsafe { MessageBoxW(None, &HSTRING::from(message), &HSTRING::from(channel().title()), MB_OK | MB_ICONERROR) };
}

pub fn run() {
    let since = Instant::now();
    if !tauri::webview_version().is_ok_and(|version| webview_supported(&version)) {
        return alert(WEBVIEW_MISSING);
    }
    let result = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| focus(app)))
        // Destes dois, só a API em Rust é usada: nenhuma permissão deles é dada a uma página.
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .invoke_handler(tauri::generate_handler![
            desktop_retry,
            desktop_info,
            desktop_external_auth,
            desktop_external_auth_end,
            desktop_external_link,
            desktop_diagnostics,
            desktop_diagnostics_mark,
            desktop_window_prepare,
            desktop_window_control,
            desktop_window_saved,
            desktop_window_save,
            desktop_window_reset,
            desktop_window_leave,
            desktop_audio_register,
            desktop_audio_unregister,
            desktop_audio_status,
            desktop_update_status,
            desktop_update_check,
            desktop_update_activity,
            desktop_update_request,
            desktop_update_cancel_schedule,
            desktop_update_cancel_exit,
            desktop_update_acknowledge,
            desktop_cache_find,
            desktop_cache_read,
            desktop_cache_write,
            desktop_cache_forget,
            desktop_cache_clear,
            desktop_cache_status,
            desktop_engine_plan
        ])
        .setup(move |app| Ok(setup(app, since)?))
        .run(tauri::generate_context!());
    if result.is_err() {
        alert(START_FAILED);
    }
}

fn setup(app: &mut tauri::App, since: Instant) -> Result<(), Box<dyn std::error::Error>> {
    let scope = AppScope::parse(env!("DNDICAS_DESKTOP_URL"))?;
    if app.config().identifier != channel().identifier() {
        return Err("a identidade do pacote não é a deste canal".into());
    }
    let folder = app.path().app_local_data_dir()?;
    fs::create_dir_all(&folder)?;
    let launches =
        fs::read_to_string(folder.join(LAUNCHES_FILE)).ok().and_then(|text| text.trim().parse::<u32>().ok()).unwrap_or(0).saturating_add(1);
    // Contador e posição da janela são acessórios: sem gravação, o aplicativo continua.
    let _ = fs::write(folder.join(LAUNCHES_FILE), launches.to_string());

    let mut capability = CapabilityBuilder::new("site").local(false).window(MAIN_WINDOW).permission("site");
    for pattern in scope.remote_patterns() {
        capability = capability.remote(pattern);
    }
    app.add_capability(capability)?;

    let cache = Cache::new(&folder, &scope);
    let updater = Updater::new(&folder, app.package_info().version.clone())?;
    let layouts = fs::read_to_string(folder.join(auxiliary::LAYOUTS_FILE)).map(|text| Layouts::read(&text)).unwrap_or_default();
    app.manage(Shell {
        scope,
        since,
        folder: folder.clone(),
        load: Mutex::default(),
        auth: Mutex::default(),
        links: Mutex::default(),
        diagnostics: Mutex::new(Diagnostics::new(launches)),
        registry: Mutex::default(),
        layouts: Mutex::new(layouts),
        exit: Mutex::default(),
        audio: Mutex::default(),
        layouts_changed: AtomicBool::new(false),
        placement: Mutex::default(),
        updater,
        cache,
    });

    let handle = app.handle().clone();
    let opener = app.handle().clone();
    let window = WebviewWindowBuilder::new(app, MAIN_WINDOW, WebviewUrl::App("index.html".into()))
        .title(channel().title())
        .inner_size(1280.0, 800.0)
        .min_inner_size(480.0, 360.0)
        .visible(false)
        .data_directory(folder.join("webview"))
        // A mesa arrasta fichas e arquivos dentro da página; o tratamento do Tauri bloquearia isso no Windows.
        .disable_drag_drop_handler()
        .zoom_hotkeys_enabled(true)
        .additional_browser_args(BROWSER_ARGS)
        .initialization_script(format!(
            "Object.defineProperty(window, '__DNDICAS_DESKTOP__', {{ value: Object.freeze({{ contract: {CONTRACT_VERSION} }}) }});{FRAMES_SCRIPT}"
        ))
        .on_navigation(move |url| navigating(&handle, url))
        // Só as auxiliares autorizadas. Nova aba vai para o navegador padrão pelo comando próprio, com a ação da pessoa conferida na página.
        .on_new_window(move |url, features| auxiliary::open(&opener, &url, features))
        .on_page_load(|window, payload| {
            if matches!(payload.event(), PageLoadEvent::Started) {
                let shell = window.state::<Shell>();
                shell.updater.committed();
                // A troca de página só chega aqui quando o documento anterior acabou: downloads não passam.
                auxiliary::orphan(window.app_handle());
                audio::page_gone(window.app_handle());
                match classify(&shell.scope, payload.url()) {
                    Destination::Site => lock(&shell.load).committed(Page::Site),
                    Destination::Bootstrap => lock(&shell.load).committed(Page::Bootstrap),
                    Destination::Blocked => {}
                }
            }
        })
        .build()?;

    restore(&window, &folder);
    let handle = app.handle().clone();
    window.on_window_event(move |event| match event {
        WindowEvent::Moved(_) | WindowEvent::Resized(_) => remember(&handle),
        WindowEvent::CloseRequested { api, .. } => {
            save(&handle);
            auxiliary::save(&handle);
            let shell = handle.state::<Shell>();
            let auxiliaries = lock(&shell.registry).count();
            let next = lock(&shell.exit).requested(auxiliaries, shell.now());
            if next != Next::Close {
                api.prevent_close();
                if next == Next::AskPage {
                    auxiliary::tell(&handle, "exit", None);
                }
                return;
            }
            if shell.updater.intercepts_exit() {
                api.prevent_close();
                if !shell.updater.cancel_waiting() {
                    updater::start_leaving(&handle, Mode::OnExit);
                }
            }
        }
        // Uma auxiliar sozinha manteria o aplicativo aberto sem ninguém para atendê-la.
        WindowEvent::Destroyed => {
            auxiliary::orphan(&handle);
            audio::page_gone(&handle);
        }
        _ => {}
    });
    watch(&window)?;
    window.show()?;

    let handle = app.handle().clone();
    thread::spawn(move || {
        for tick in 1_u64.. {
            thread::sleep(Duration::from_secs(1));
            let Some(window) = handle.get_webview_window(MAIN_WINDOW) else { return };
            let shell = handle.state::<Shell>();
            let action = lock(&shell.load).tick(shell.now());
            act(&handle, action);
            updater::tick(&handle, tick);
            auxiliary::tick(&handle);
            shell.cache.tick(tick);
            let shown = |window: &WebviewWindow| window.is_visible().unwrap_or(false) && !window.is_minimized().unwrap_or(true);
            let active = shown(&window) || auxiliary::all(&handle).iter().any(shown);
            if lock(&shell.diagnostics).sample_due(active, shell.now()) {
                sample(&window);
            }
            if active && tick % DENIALS_EVERY_TICKS == 0 {
                // Runtime sem este recurso segue com o comportamento padrão de permissões.
                let _ = window.with_webview(|view| {
                    let _ = unsafe { view.controller().CoreWebView2().and_then(|core| forget_denials(&core)) };
                });
            }
        }
    });
    Ok(())
}

/// Os do Tauri, que esta opção substitui, e mais um: minimizada por muito tempo, a principal ainda atende as auxiliares, e o
/// Chromium deixaria os temporizadores dela, como o do salvamento automático, em um por minuto.
const BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,IntensiveWakeUpThrottling \
--autoplay-policy=no-user-gesture-required";

/// Antes da página: as bibliotecas guardam a função de quadros ao carregar. Com a principal minimizada, a página repassa os
/// pedidos a uma auxiliar visível.
const FRAMES_SCRIPT: &str = "(() => {
    const request = window.requestAnimationFrame.bind(window), cancel = window.cancelAnimationFrame.bind(window);
    const frames = { request, cancel };
    Object.defineProperty(window, '__DNDICAS_FRAMES__', { value: frames });
    window.requestAnimationFrame = (callback) => frames.request(callback);
    window.cancelAnimationFrame = (id) => frames.cancel(id);
})()";

fn focus(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

// --- Navegação e recuperação ---

fn navigating(app: &AppHandle, url: &Url) -> bool {
    // A primeira navegação pode ocorrer antes de o estado estar pronto só se a ordem do `setup` mudar.
    let shell = app.state::<Shell>();
    let page = match classify(&shell.scope, url) {
        Destination::Site if shell.updater.frozen() => return false,
        Destination::Site => Page::Site,
        Destination::Bootstrap => Page::Bootstrap,
        Destination::Blocked => return false,
    };
    lock(&shell.load).started(page, url, shell.now());
    shell.updater.navigated();
    true
}

fn act(app: &AppHandle, action: Action) {
    let shell = app.state::<Shell>();
    let target = match action {
        Action::None => return,
        Action::Ready => {
            lock(&shell.diagnostics).interface_ready(shell.now());
            return;
        }
        Action::OpenSite => lock(&shell.load).retry(shell.scope.home()),
        Action::ShowFailure { failure, step } => {
            let handle = app.clone();
            let _ = app.run_on_main_thread(move || show_failure(&handle, failure, step));
            return;
        }
    };
    navigate_window(app, target);
}

/// Na thread da janela, a mesma dos avisos do WebView2: nenhuma navegação é registrada entre a conferência e a troca de página.
fn show_failure(app: &AppHandle, failure: Failure, step: u64) {
    let shell = app.state::<Shell>();
    if !lock(&shell.load).still_applies(step) {
        return;
    }
    lock(&shell.diagnostics).page_failed();
    if let Ok(url) = Url::parse(&format!("http://tauri.localhost/index.html?falha={}", failure.code())) {
        navigate_window(app, url);
    }
}

fn navigate_window(app: &AppHandle, target: Url) {
    if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
        let _ = window.navigate(target);
    }
}

/// Eventos do WebView2 que o Tauri não expõe: desfecho do carregamento, origem dos pedidos de permissão e queda do processo.
fn watch(window: &WebviewWindow) -> tauri::Result<()> {
    let app = window.app_handle().clone();
    window.with_webview(move |view| {
        let watched = unsafe { view.controller().CoreWebView2().and_then(|core| bind(&core, &app)) };
        if watched.is_err() {
            alert(START_FAILED);
            app.exit(1);
        }
    })
}

unsafe fn bind(core: &ICoreWebView2, app: &AppHandle) -> windows::core::Result<()> {
    let mut token = 0;

    // Roda depois do tratamento do Tauri, que já registrou o destino ou cancelou a navegação proibida.
    let handle = app.clone();
    let starting = NavigationStartingEventHandler::create(Box::new(move |_, args| {
        let Some(args) = args else { return Ok(()) };
        let (mut cancelled, mut navigation) = (BOOL::default(), 0);
        args.Cancel(&mut cancelled)?;
        args.NavigationId(&mut navigation)?;
        if !cancelled.as_bool() {
            let shell = handle.state::<Shell>();
            lock(&shell.load).identified(navigation);
            shell.updater.identified(navigation);
        }
        Ok(())
    }));
    core.add_NavigationStarting(&starting, &mut token)?;

    let handle = app.clone();
    let download = DownloadStartingEventHandler::create(Box::new(move |_, args| {
        let Some(args) = args else { return Ok(()) };
        let mut address = PWSTR::null();
        args.DownloadOperation()?.Uri(&mut address)?;
        if let Ok(url) = Url::parse(&take_pwstr(address)) {
            let shell = handle.state::<Shell>();
            lock(&shell.load).downloading(&url, shell.now());
        }
        Ok(())
    }));
    core.cast::<ICoreWebView2_4>()?.add_DownloadStarting(&download, &mut token)?;

    let handle = app.clone();
    let completed = NavigationCompletedEventHandler::create(Box::new(move |_, args| {
        let Some(args) = args else { return Ok(()) };
        let (mut success, mut error, mut http, mut navigation) = (BOOL::default(), COREWEBVIEW2_WEB_ERROR_STATUS::default(), 0, 0);
        args.IsSuccess(&mut success)?;
        args.WebErrorStatus(&mut error)?;
        args.NavigationId(&mut navigation)?;
        if let Ok(args) = args.cast::<ICoreWebView2NavigationCompletedEventArgs2>() {
            args.HttpStatusCode(&mut http)?;
        }
        let shell = handle.state::<Shell>();
        shell.updater.completed(navigation);
        let action = lock(&shell.load).completed(navigation, load_outcome(success.as_bool(), http, error.0), shell.now());
        act(&handle, action);
        Ok(())
    }));
    core.add_NavigationCompleted(&completed, &mut token)?;

    guard_permissions(core, app)?;

    let handle = app.clone();
    let failed = ProcessFailedEventHandler::create(Box::new(move |_, args| {
        let Some(args) = args else { return Ok(()) };
        let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND::default();
        args.ProcessFailedKind(&mut kind)?;
        if kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED {
            let shell = handle.state::<Shell>();
            shell.updater.navigated();
            auxiliary::orphan(&handle);
            audio::page_gone(&handle);
            let action = lock(&shell.load).crashed();
            act(&handle, action);
        } else if kind == COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED {
            save(&handle);
            auxiliary::save(&handle);
            alert(WEBVIEW_CLOSED);
            handle.exit(1);
        }
        Ok(())
    }));
    core.add_ProcessFailed(&failed, &mut token)
}

/// Quem pode pedir câmera, microfone e os demais recursos do aparelho. Vale igual nas auxiliares.
unsafe fn guard_permissions(core: &ICoreWebView2, app: &AppHandle) -> windows::core::Result<()> {
    let mut token = 0;
    let handle = app.clone();
    let permission = PermissionRequestedEventHandler::create(Box::new(move |_, args| {
        let Some(args) = args else { return Ok(()) };
        let (mut kind, mut origin) = (COREWEBVIEW2_PERMISSION_KIND::default(), PWSTR::null());
        args.PermissionKind(&mut kind)?;
        args.Uri(&mut origin)?;
        if !may_ask(&handle.state::<Shell>().scope, &take_pwstr(origin), permission_of(kind)) {
            args.SetState(COREWEBVIEW2_PERMISSION_STATE_DENY)?;
        }
        Ok(())
    }));
    core.add_PermissionRequested(&permission, &mut token)
}

/// As falhas do processo já chegam pela janela principal, que divide o ambiente com as auxiliares.
pub fn watch_auxiliary(window: &WebviewWindow) -> tauri::Result<()> {
    let app = window.app_handle().clone();
    let label = window.label().to_owned();
    window.with_webview(move |view| {
        let guarded = unsafe { view.controller().CoreWebView2().and_then(|core| guard_permissions(&core, &app)) };
        if guarded.is_err() {
            if let Some(window) = app.get_webview_window(&label) {
                let _ = window.destroy();
            }
        }
    })
}

fn permission_of(kind: COREWEBVIEW2_PERMISSION_KIND) -> Permission {
    if kind == COREWEBVIEW2_PERMISSION_KIND_CAMERA || kind == COREWEBVIEW2_PERMISSION_KIND_MICROPHONE {
        Permission::Media
    } else if kind == COREWEBVIEW2_PERMISSION_KIND_CLIPBOARD_READ {
        Permission::Clipboard
    } else if kind == COREWEBVIEW2_PERMISSION_KIND_AUTOPLAY || kind == COREWEBVIEW2_PERMISSION_KIND_MULTIPLE_AUTOMATIC_DOWNLOADS {
        Permission::Playback
    } else {
        Permission::Other
    }
}

/// O WebView2 guarda a recusa de câmera e microfone e não tem a tela de permissões do navegador para desfazê-la.
/// A recusa volta a "perguntar" em instantes; o que foi permitido continua permitido.
unsafe fn forget_denials(core: &ICoreWebView2) -> windows::core::Result<()> {
    let profile: ICoreWebView2Profile4 = core.cast::<ICoreWebView2_13>()?.Profile()?.cast()?;
    let owner = profile.clone();
    let handler = GetNonDefaultPermissionSettingsCompletedHandler::create(Box::new(
        move |result: windows::core::Result<()>, settings: Option<ICoreWebView2PermissionSettingCollectionView>| {
            result?;
            let Some(settings) = settings else { return Ok(()) };
            let mut count = 0;
            settings.Count(&mut count)?;
            for index in 0..count {
                let setting = settings.GetValueAtIndex(index)?;
                let (mut kind, mut state) = (COREWEBVIEW2_PERMISSION_KIND::default(), COREWEBVIEW2_PERMISSION_STATE::default());
                setting.PermissionKind(&mut kind)?;
                setting.PermissionState(&mut state)?;
                if permission_of(kind) == Permission::Media && state == COREWEBVIEW2_PERMISSION_STATE_DENY {
                    let mut origin = PWSTR::null();
                    setting.PermissionOrigin(&mut origin)?;
                    let done = SetPermissionStateCompletedHandler::create(Box::new(|_| Ok(())));
                    owner.SetPermissionState(kind, &HSTRING::from(take_pwstr(origin)), COREWEBVIEW2_PERMISSION_STATE_DEFAULT, &done)?;
                }
            }
            Ok(())
        },
    ));
    profile.GetNonDefaultPermissionSettings(&handler)
}

// --- Posição da janela ---

fn restore(window: &WebviewWindow, folder: &std::path::Path) {
    let screens: Vec<Area> = window
        .available_monitors()
        .unwrap_or_default()
        .iter()
        .map(|monitor| {
            let area = monitor.work_area();
            Area { x: area.position.x, y: area.position.y, width: area.size.width, height: area.size.height }
        })
        .collect();
    let saved = fs::read_to_string(folder.join(PLACEMENT_FILE)).ok().and_then(|text| read_placement(&text));
    let Some(placement) = saved.and_then(|saved| fit(saved, &screens)) else { return };
    let Area { x, y, width, height } = placement.area;
    let _ = window.set_position(PhysicalPosition::new(x, y));
    let _ = window.set_size(PhysicalSize::new(width, height));
    *lock(&window.state::<Shell>().placement) = Some(placement);
    if placement.maximized {
        let _ = window.maximize();
    }
}

/// Guarda a medida normal, para a janela maximizada voltar ao tamanho anterior.
fn remember(app: &AppHandle) {
    let Some(window) = app.get_webview_window(MAIN_WINDOW) else { return };
    if window.is_minimized().unwrap_or(true) || window.is_maximized().unwrap_or(true) {
        return;
    }
    if let (Ok(position), Ok(size)) = (window.outer_position(), window.inner_size()) {
        let area = Area { x: position.x, y: position.y, width: size.width, height: size.height };
        *lock(&app.state::<Shell>().placement) = Some(Placement { area, maximized: false });
    }
}

pub fn save(app: &AppHandle) {
    let maximized = app.get_webview_window(MAIN_WINDOW).is_some_and(|window| window.is_maximized().unwrap_or(false));
    let shell = app.state::<Shell>();
    let placement = *lock(&shell.placement);
    if let Some(text) = placement.and_then(|placement| serde_json::to_string(&Placement { maximized, ..placement }).ok()) {
        let _ = fs::write(shell.folder.join(PLACEMENT_FILE), text);
    }
}

// --- Memória ---

fn private_bytes(process: u32) -> Option<u64> {
    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_VM_READ, false, process).ok()?;
        let mut counters = PROCESS_MEMORY_COUNTERS_EX::default();
        let size = size_of::<PROCESS_MEMORY_COUNTERS_EX>() as u32;
        let read = GetProcessMemoryInfo(handle, (&raw mut counters).cast(), size);
        let _ = CloseHandle(handle);
        read.ok().map(|()| counters.PrivateUsage as u64)
    }
}

/// O perfil do WebView2 é exclusivo desta instância, então todos os processos do ambiente são dela.
unsafe fn webview_processes(environment: &ICoreWebView2Environment) -> windows::core::Result<Vec<u32>> {
    let processes = environment.cast::<ICoreWebView2Environment8>()?.GetProcessInfos()?;
    let mut count = 0;
    processes.Count(&mut count)?;
    (0..count)
        .map(|index| {
            let mut id = 0;
            processes.GetValueAtIndex(index)?.ProcessId(&mut id)?;
            Ok(id as u32)
        })
        .collect()
}

fn sample(window: &WebviewWindow) {
    let app = window.app_handle().clone();
    let asked = window.with_webview(move |view| {
        let processes = unsafe { webview_processes(&view.environment()) }.unwrap_or_default();
        let webview = processes.into_iter().map(|id| (id, private_bytes(id))).collect();
        lock(&app.state::<Shell>().diagnostics).sampled(Some(Sample { main: private_bytes(std::process::id()), webview }));
    });
    if asked.is_err() {
        lock(&window.state::<Shell>().diagnostics).sampled(None);
    }
}

// --- Comandos ---

fn check(window: &WebviewWindow, shell: &Shell, caller: Caller) -> Result<(), Refusal> {
    let page = window.url().map_err(|_| Refusal::Forbidden)?;
    authorize(&shell.scope, window.label(), &page, caller)
}

fn open(url: Url) -> Result<(), Refusal> {
    tauri_plugin_opener::open_url(url.as_str(), None::<&str>).map_err(|_| Refusal::Failed)
}

#[tauri::command(async)]
fn desktop_retry(window: WebviewWindow, shell: State<'_, Shell>) -> Result<(), Refusal> {
    check(&window, &shell, Caller::Bootstrap)?;
    act(window.app_handle(), Action::OpenSite);
    Ok(())
}

#[tauri::command(async)]
fn desktop_info(window: WebviewWindow, shell: State<'_, Shell>) -> Result<DesktopInfo, Refusal> {
    check(&window, &shell, Caller::Site)?;
    Ok(DesktopInfo::current(channel(), window.app_handle().package_info().version.to_string()))
}

#[tauri::command(async)]
fn desktop_external_auth(window: WebviewWindow, shell: State<'_, Shell>, reference: String) -> Result<(), Refusal> {
    check(&window, &shell, Caller::Site)?;
    lock(&shell.auth).open(&reference, shell.now())?;
    open(shell.scope.external_auth(&reference))
}

#[tauri::command(async)]
fn desktop_external_auth_end(window: WebviewWindow, shell: State<'_, Shell>, reference: String, completed: bool) -> Result<(), Refusal> {
    check(&window, &shell, Caller::Site)?;
    lock(&shell.auth).finish(&reference, shell.now())?;
    if completed {
        focus(window.app_handle());
    }
    Ok(())
}

#[tauri::command(async)]
fn desktop_external_link(window: WebviewWindow, shell: State<'_, Shell>, url: String) -> Result<(), Refusal> {
    check(&window, &shell, Caller::Site)?;
    let url = external_link(&shell.scope, &url).map_err(|_| Refusal::Invalid)?;
    if !lock(&shell.links).allow(shell.now()) {
        return Err(Refusal::TooMany);
    }
    open(url)
}

#[tauri::command(async)]
fn desktop_diagnostics(window: WebviewWindow, shell: State<'_, Shell>) -> Result<Report, Refusal> {
    check(&window, &shell, Caller::Site)?;
    Ok(lock(&shell.diagnostics).report(shell.now()))
}

#[tauri::command(async)]
fn desktop_diagnostics_mark(window: WebviewWindow, shell: State<'_, Shell>, signal: Signal) -> Result<(), Refusal> {
    check(&window, &shell, Caller::Site)?;
    lock(&shell.diagnostics).mark(signal, shell.now());
    Ok(())
}

#[tauri::command(async)]
fn desktop_window_prepare(
    window: WebviewWindow,
    shell: State<'_, Shell>,
    kind: Kind,
    context: String,
    key: String,
    restored: bool,
) -> Result<Ticket, Refusal> {
    check(&window, &shell, Caller::Site)?;
    let ticket = if shell.updater.frozen() {
        Err(Refusal::Stale)
    } else {
        lock(&shell.registry).prepare(kind, &context, &key, restored, shell.now())
    };
    if ticket.is_err() {
        lock(&shell.diagnostics).window_failed();
    }
    ticket
}

#[tauri::command(async)]
fn desktop_window_control(window: WebviewWindow, shell: State<'_, Shell>, id: u32, action: Control) -> Result<(), Refusal> {
    check(&window, &shell, Caller::Site)?;
    auxiliary::control(window.app_handle(), id, action)
}

#[tauri::command(async)]
fn desktop_window_saved(window: WebviewWindow, shell: State<'_, Shell>, context: String) -> Result<Vec<SavedWindow>, Refusal> {
    check(&window, &shell, Caller::Site)?;
    Ok(lock(&shell.layouts).windows(&context).to_vec())
}

#[tauri::command(async)]
fn desktop_window_save(
    window: WebviewWindow,
    shell: State<'_, Shell>,
    context: String,
    key: String,
    detached: bool,
    zoom: Option<f64>,
) -> Result<(), Refusal> {
    check(&window, &shell, Caller::Site)?;
    let zoom = zoom.filter(|zoom| ZOOM.contains(zoom));
    let known = lock(&shell.layouts).change(&context, &key, |saved| (saved.detached, saved.zoom) = (detached, zoom));
    shell.changed();
    known.then_some(()).ok_or(Refusal::Stale)
}

#[tauri::command(async)]
fn desktop_window_reset(window: WebviewWindow, shell: State<'_, Shell>, context: String) -> Result<(), Refusal> {
    check(&window, &shell, Caller::Site)?;
    lock(&shell.layouts).reset(&context);
    shell.changed();
    Ok(())
}

/// Resposta da página ao aviso de saída com auxiliares abertas.
#[tauri::command(async)]
fn desktop_window_leave(window: WebviewWindow, shell: State<'_, Shell>, decision: Decision) -> Result<(), Refusal> {
    check(&window, &shell, Caller::Site)?;
    if !lock(&shell.exit).answered(decision) {
        return Err(Refusal::Stale);
    }
    if decision == Decision::Leave {
        window.close().map_err(|_| Refusal::Failed)?;
    }
    Ok(())
}

/// Registra a combinação da fala no lugar da anterior e devolve o número que os avisos repetem.
#[tauri::command(async)]
fn desktop_audio_register(window: WebviewWindow, shell: State<'_, Shell>, shortcut: String) -> Result<u32, Refusal> {
    check(&window, &shell, Caller::Site)?;
    audio::register(window.app_handle(), &shortcut)
}

#[tauri::command(async)]
fn desktop_audio_unregister(window: WebviewWindow, shell: State<'_, Shell>, id: u32) -> Result<(), Refusal> {
    check(&window, &shell, Caller::Site)?;
    audio::unregister(window.app_handle(), id)
}

#[tauri::command(async)]
fn desktop_audio_status(window: WebviewWindow, shell: State<'_, Shell>) -> Result<AudioStatus, Refusal> {
    check(&window, &shell, Caller::Site)?;
    Ok(audio::status(window.app_handle()))
}

#[tauri::command(async)]
fn desktop_update_status(window: WebviewWindow, shell: State<'_, Shell>) -> Result<Status, Refusal> {
    check(&window, &shell, Caller::Site)?;
    Ok(shell.updater.status())
}

#[tauri::command(async)]
fn desktop_update_check(window: WebviewWindow, shell: State<'_, Shell>) -> Result<(), Refusal> {
    check(&window, &shell, Caller::Site)?;
    shell.updater.check()
}

#[tauri::command(async)]
fn desktop_update_activity(
    window: WebviewWindow,
    shell: State<'_, Shell>,
    page: u64,
    probe: Option<u64>,
    frozen: Option<bool>,
    holds: Vec<Hold>,
) -> Result<(), Refusal> {
    check(&window, &shell, Caller::Site)?;
    shell.updater.report(page, probe, frozen.unwrap_or(false), holds)
}

#[tauri::command(async)]
fn desktop_update_request(window: WebviewWindow, shell: State<'_, Shell>, request: Request) -> Result<(), Refusal> {
    check(&window, &shell, Caller::Site)?;
    shell.updater.request(window.app_handle(), request)
}

#[tauri::command(async)]
fn desktop_update_cancel_schedule(window: WebviewWindow, shell: State<'_, Shell>) -> Result<(), Refusal> {
    check(&window, &shell, Caller::Site)?;
    shell.updater.cancel_schedule()
}

#[tauri::command(async)]
fn desktop_update_cancel_exit(window: WebviewWindow, shell: State<'_, Shell>, exit: u64) -> Result<(), Refusal> {
    check(&window, &shell, Caller::Site)?;
    shell.updater.cancel_exit(exit)
}

#[tauri::command(async)]
fn desktop_update_acknowledge(window: WebviewWindow, shell: State<'_, Shell>) -> Result<(), Refusal> {
    check(&window, &shell, Caller::Site)?;
    shell.updater.acknowledge()
}

#[tauri::command(async)]
fn desktop_cache_find(window: WebviewWindow, shell: State<'_, Shell>, at: Address) -> Result<Found, Refusal> {
    check(&window, &shell, Caller::Site)?;
    shell.cache.get()?.find(&at)
}

/// Responde em bytes, sem passar por JSON.
#[tauri::command(async)]
fn desktop_cache_read(
    window: WebviewWindow,
    shell: State<'_, Shell>,
    at: Address,
    tag: String,
    secret: String,
) -> Result<IpcResponse, Refusal> {
    check(&window, &shell, Caller::Site)?;
    shell.cache.get()?.read(&at, &tag, &secret).map(IpcResponse::new)
}

/// O corpo é o arquivo; o resto vem no cabeçalho. Sem o transporte binário do Tauri, nada é guardado.
#[tauri::command(async)]
fn desktop_cache_write(window: WebviewWindow, shell: State<'_, Shell>, request: IpcRequest<'_>) -> Result<(), Refusal> {
    check(&window, &shell, Caller::Site)?;
    let InvokeBody::Raw(body) = request.body() else { return Err(Refusal::Invalid) };
    let header = request.headers().get("x-map-entry").and_then(|value| value.to_str().ok()).ok_or(Refusal::Invalid)?;
    let header: Header = serde_json::from_str(header).map_err(|_| Refusal::Invalid)?;
    shell.cache.get()?.write(header, body.clone())
}

#[tauri::command(async)]
fn desktop_cache_forget(window: WebviewWindow, shell: State<'_, Shell>, target: Target) -> Result<CacheStatus, Refusal> {
    check(&window, &shell, Caller::Site)?;
    shell.cache.get()?.forget(&target)
}

#[tauri::command(async)]
fn desktop_cache_clear(window: WebviewWindow, shell: State<'_, Shell>) -> Result<CacheStatus, Refusal> {
    check(&window, &shell, Caller::Site)?;
    Ok(shell.cache.get()?.clear())
}

#[tauri::command(async)]
fn desktop_cache_status(window: WebviewWindow, shell: State<'_, Shell>) -> Result<CacheStatus, Refusal> {
    check(&window, &shell, Caller::Site)?;
    Ok(shell.cache.get()?.status())
}

#[tauri::command(async)]
fn desktop_engine_plan(window: WebviewWindow, shell: State<'_, Shell>, view: MapView, previous: Option<u32>) -> Result<MapPlan, Refusal> {
    check(&window, &shell, Caller::Site)?;
    native_engine::plan(view, previous)
}
