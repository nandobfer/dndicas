//! Executa o que `update` decide: rede, perguntas nativas e instalador. A página nunca escolhe endereço, chave, canal ou arquivo.

use std::{
    env, fs,
    path::Path,
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    thread,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use reqwest::redirect::Policy;
use semver::Version;
use tauri::{async_runtime::JoinHandle, AppHandle, Manager, Url, WebviewWindow};
use tauri_plugin_updater::UpdaterExt;
use windows::{
    core::{HSTRING, PCWSTR},
    Networking::Connectivity::{NetworkConnectivityLevel, NetworkCostType, NetworkInformation},
    Win32::UI::Controls::{
        TaskDialogIndirect, TASKDIALOGCONFIG, TASKDIALOGCONFIG_0, TASKDIALOG_BUTTON, TDF_ALLOW_DIALOG_CANCELLATION,
        TDF_POSITION_RELATIVE_TO_WINDOW, TD_INFORMATION_ICON, TD_WARNING_ICON,
    },
};

use dndicas_desktop::{
    contracts::{Refusal, MAIN_WINDOW},
    update::{
        activity::{Activity, Hold, Holds},
        channel::Distribution,
        diagnostics::Failure,
        install::{leave, Answer, Leaving, Mode, Port, Question},
        manifest::{read, Release, MAX_MANIFEST, PLATFORM},
        persistence::{Saved, Store},
        Command, Request, Status, Updates,
    },
};

use super::{
    auxiliary,
    windows::{channel, lock, save, Shell},
};

const NETWORK_EVERY_TICKS: u64 = 10;
const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
const MANIFEST_TIMEOUT: Duration = Duration::from_secs(30);
const PACKAGE_TIMEOUT: Duration = Duration::from_secs(30 * 60);
/// Transferência parada por este tempo é uma queda.
const STALL_TIMEOUT: Duration = Duration::from_secs(45);
const MAX_REDIRECTS: usize = 5;
const ANSWER_STEPS: u32 = 30;
const ANSWER_STEP: Duration = Duration::from_millis(100);

/// Os mesmos nomes de `installer.nsh`.
const MARK_FILE: &str = "instalacao.txt";
const MARK_ARGUMENT: &str = "/INICIO=";

const PROCEED: i32 = 101;
const LEAVE: i32 = 102;
const STAY: i32 = 103;

pub struct Updater {
    since: Instant,
    installed: Version,
    store: Store,
    updates: Mutex<Updates>,
    activity: Mutex<Activity>,
    network: Mutex<Holds>,
    /// Pacote conferido, à espera da hora de instalar.
    package: Mutex<Option<(Version, Vec<u8>)>>,
    transfer: Mutex<Option<JoinHandle<()>>>,
    /// Janela parada enquanto o instalador é preparado.
    frozen: AtomicBool,
}

impl Updater {
    pub fn new(folder: &Path, installed: Version) -> Result<Self, String> {
        let distribution =
            Distribution::parse(env!("DNDICAS_DESKTOP_CHANNEL"), env!("DNDICAS_DESKTOP_UPDATE_KEY"), env!("DNDICAS_DESKTOP_UPDATE_URL"))?;
        let store = Store::new(folder);
        let mut updates = Updates::new(distribution, &installed, store.load(), wall() ^ u64::from(std::process::id()), wall());
        updates.measure(&mark(), wall());
        // Se não gravar, o desfecho é calculado de novo na próxima abertura.
        let _ = store.save(|| updates.saved().clone());
        Ok(Self {
            since: Instant::now(),
            installed,
            store,
            updates: Mutex::new(updates),
            activity: Mutex::default(),
            network: Mutex::default(),
            package: Mutex::default(),
            transfer: Mutex::default(),
            frozen: AtomicBool::new(false),
        })
    }

    fn now(&self) -> u64 {
        self.since.elapsed().as_millis() as u64
    }

    fn holds(&self) -> Holds {
        let network = lock(&self.network).clone();
        &lock(&self.activity).holds(self.now()) | &network
    }

    fn persist(&self) -> Result<(), Refusal> {
        self.store.save(|| lock(&self.updates).saved().clone()).map_err(|_| Refusal::Failed)
    }

    // --- Avisos da janela ---

    pub fn navigated(&self) {
        lock(&self.activity).navigated();
    }
    pub fn identified(&self, navigation: u64) {
        lock(&self.activity).identified(navigation);
    }
    pub fn committed(&self) {
        lock(&self.activity).committed();
    }
    pub fn completed(&self, navigation: u64) {
        lock(&self.activity).completed(navigation);
    }

    pub fn frozen(&self) -> bool {
        self.frozen.load(Ordering::SeqCst)
    }

    /// Fechar a janela enquanto a saída espera uma verificação desiste da atualização.
    pub fn cancel_waiting(&self) -> bool {
        lock(&self.updates).cancel_waiting()
    }

    pub fn intercepts_exit(&self) -> bool {
        lock(&self.updates).intercepts_exit()
    }

    // --- Pedidos da página ---

    pub fn status(&self) -> Status {
        let page = lock(&self.activity).page();
        let holds = self.holds();
        lock(&self.updates).status(page, &holds)
    }

    pub fn check(&self) -> Result<(), Refusal> {
        lock(&self.updates).check_now(self.now())
    }

    pub fn report(&self, page: u64, probe: Option<u64>, frozen: bool, holds: Vec<Hold>) -> Result<(), Refusal> {
        lock(&self.activity).report(self.now(), page, probe, frozen, holds)
    }

    pub fn request(&self, app: &AppHandle, request: Request) -> Result<(), Refusal> {
        lock(&self.updates).request(request)?;
        match request {
            Request::InstallNow => start_leaving(app, Mode::Now),
            Request::InstallOnExit => self.persist()?,
            Request::Download => {}
        }
        Ok(())
    }

    pub fn cancel_schedule(&self) -> Result<(), Refusal> {
        lock(&self.updates).cancel_schedule()?;
        self.persist()
    }

    pub fn cancel_exit(&self, exit: u64) -> Result<(), Refusal> {
        lock(&self.updates).cancel_exit(exit)
    }

    pub fn acknowledge(&self) -> Result<(), Refusal> {
        lock(&self.updates).acknowledge();
        self.persist()
    }
}

/// Deixada pelo instalador ao lado do executável.
fn mark() -> String {
    env::current_exe().ok().and_then(|path| fs::read_to_string(path.with_file_name(MARK_FILE)).ok()).unwrap_or_default()
}

fn wall() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |time| time.as_millis() as u64)
}

// --- Verificação e download ---

pub fn tick(app: &AppHandle, tick: u64) {
    let shell = app.state::<Shell>();
    let updater = &shell.updater;
    if tick % NETWORK_EVERY_TICKS == 1 {
        let network = network();
        *lock(&updater.network) = network;
        // Aberto antes de o instalador terminar: a marca dele ainda vai chegar.
        let measuring = lock(&updater.updates).measuring();
        if measuring {
            let mark = mark();
            let finished = lock(&updater.updates).measure(&mark, wall());
            if finished {
                let _ = updater.persist();
            }
        }
    }
    let holds = updater.holds();
    let command = {
        let mut updates = lock(&updater.updates);
        let command = updates.tick(updater.now(), &holds);
        let downloading = updates.downloading();
        let wanted = updates.ready().is_some() || updates.intercepts_exit();
        drop(updates);
        if !downloading {
            // Interrompida, a requisição para já, mesmo sem receber mais nada. Se já terminou, não muda nada.
            if let Some(transfer) = lock(&updater.transfer).take() {
                transfer.abort();
            }
        }
        if !wanted {
            discard(updater);
        }
        command
    };
    match command {
        Command::None => {}
        Command::Check(attempt) => {
            tauri::async_runtime::spawn(check(app.clone(), attempt));
        }
        Command::Download(attempt, release) => {
            let transfer = tauri::async_runtime::spawn(download(app.clone(), attempt, release));
            *lock(&updater.transfer) = Some(transfer);
        }
    }
}

/// Solta a memória de um pacote que deixou de valer. A ordem das travas é sempre pacote e depois estado.
fn discard(updater: &Updater) {
    let mut package = lock(&updater.package);
    let updates = lock(&updater.updates);
    if updates.ready().is_none() && !updates.intercepts_exit() {
        *package = None;
    }
}

fn network() -> Holds {
    let Ok(profile) = NetworkInformation::GetInternetConnectionProfile() else { return Holds::from([Hold::Offline]) };
    if profile.GetNetworkConnectivityLevel().is_ok_and(|level| level != NetworkConnectivityLevel::InternetAccess) {
        return Holds::from([Hold::Offline]);
    }
    let limited = profile.GetConnectionCost().is_ok_and(|cost| {
        cost.NetworkCostType().is_ok_and(|kind| kind == NetworkCostType::Fixed || kind == NetworkCostType::Variable)
            || cost.Roaming().unwrap_or(false)
            || cost.OverDataLimit().unwrap_or(false)
    });
    if limited {
        Holds::from([Hold::Metered])
    } else {
        Holds::new()
    }
}

fn failure_of(error: reqwest::Error) -> Failure {
    if error.is_timeout() {
        Failure::Timeout
    } else if error.is_redirect() {
        Failure::Unavailable
    } else {
        Failure::Network
    }
}

/// Só HTTPS, só para os destinos da distribuição e com limite de tempo e tamanho. `keep` devolve `false` para parar.
async fn fetch(
    distribution: &Distribution,
    address: &Url,
    limit: u64,
    timeout: Duration,
    mut keep: impl FnMut(u64) -> bool + Send,
) -> Result<Vec<u8>, Failure> {
    let allowed = distribution.clone();
    let policy = Policy::custom(move |attempt| {
        if attempt.previous().len() > MAX_REDIRECTS || !allowed.may_redirect(attempt.url()) {
            attempt.error("destino não permitido")
        } else {
            attempt.follow()
        }
    });
    let client = reqwest::Client::builder()
        .https_only(true)
        .user_agent("Dndicas-Desktop")
        .connect_timeout(CONNECT_TIMEOUT)
        .read_timeout(STALL_TIMEOUT)
        .timeout(timeout)
        .redirect(policy)
        .build()
        .map_err(failure_of)?;
    let mut response = client.get(address.clone()).send().await.map_err(failure_of)?;
    if !response.status().is_success() {
        return Err(Failure::Unavailable);
    }
    if response.content_length().is_some_and(|length| length > limit) {
        return Err(Failure::Manifest);
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(failure_of)? {
        if (bytes.len() + chunk.len()) as u64 > limit || !keep(chunk.len() as u64) {
            return Err(Failure::Manifest);
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

async fn check(app: AppHandle, attempt: u64) {
    let shell = app.state::<Shell>();
    let updater = &shell.updater;
    let distribution = lock(&updater.updates).distribution().cloned();
    let Some(distribution) = distribution else { return };
    let result = fetch(&distribution, &distribution.manifest, MAX_MANIFEST as u64, MANIFEST_TIMEOUT, |_| true)
        .await
        .and_then(|bytes| read(&bytes, &distribution, &updater.installed));
    lock(&updater.updates).checked(attempt, result, updater.now(), wall());
}

async fn download(app: AppHandle, attempt: u64, release: Box<Release>) {
    let shell = app.state::<Shell>();
    let updater = &shell.updater;
    let distribution = lock(&updater.updates).distribution().cloned();
    let Some(distribution) = distribution else { return };
    let fetched =
        fetch(&distribution, &release.url, release.size, PACKAGE_TIMEOUT, |bytes| lock(&updater.updates).received(attempt, bytes)).await;
    let checked = fetched.and_then(|bytes| {
        lock(&updater.updates).verifying(attempt);
        release.check_package(&bytes, &distribution.key).map(|()| bytes)
    });
    let mut package = lock(&updater.package);
    let (result, bytes) = match checked {
        Ok(bytes) => (Ok(()), Some(bytes)),
        Err(failure) => (Err(failure), None),
    };
    if lock(&updater.updates).downloaded(attempt, result, updater.now()) {
        *package = bytes.map(|bytes| (release.version.clone(), bytes));
    }
}

// --- Saída e instalação ---

/// Em outra thread: a pergunta espera a pessoa, e a janela precisa continuar respondendo.
pub fn start_leaving(app: &AppHandle, mode: Mode) {
    let app = app.clone();
    thread::spawn(move || {
        let shell = app.state::<Shell>();
        let mut port = Exit { app: &app, updater: &shell.updater };
        if leave(&shell.updater.updates, mode, &mut port) == Ok(Leaving::WithoutUpdating) {
            if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
                // `destroy` não passa de novo pelo pedido de fechamento.
                let _ = window.destroy();
            }
        }
    });
}

struct Exit<'a> {
    app: &'a AppHandle,
    updater: &'a Updater,
}

impl Port for Exit<'_> {
    fn activity(&mut self) -> Holds {
        let unknown = Holds::from([Hold::Unknown]);
        let Some(window) = self.app.get_webview_window(MAIN_WINDOW) else { return unknown };
        let probe = lock(&self.updater.activity).ask();
        let question = format!("window.dispatchEvent(new CustomEvent('dndicas-desktop-activity', {{ detail: {probe} }}))");
        if window.eval(question).is_err() {
            return unknown;
        }
        for _ in 0..ANSWER_STEPS {
            thread::sleep(ANSWER_STEP);
            let activity = lock(&self.updater.activity);
            if activity.answered(probe) {
                return activity.holds(self.updater.now());
            }
        }
        unknown
    }

    fn ask(&mut self, question: Question, release: &Release) -> Answer {
        let Some(window) = self.app.get_webview_window(MAIN_WINDOW) else { return Answer::Stay };
        let version = &release.version;
        let pressed = match question {
            Question::Install(Mode::Now) => dialog(
                &window,
                TD_INFORMATION_ICON,
                "Atualizar o Dndicas Desktop?",
                &format!("O aplicativo será fechado para instalar a versão {version} e aberto novamente ao concluir."),
                &[(PROCEED, "Atualizar agora"), (STAY, "Cancelar")],
            ),
            Question::Install(Mode::OnExit) => dialog(
                &window,
                TD_INFORMATION_ICON,
                "Atualizar antes de sair?",
                &format!("A versão {version} será instalada e o aplicativo continuará fechado."),
                &[(PROCEED, "Atualizar e sair"), (LEAVE, "Sair sem atualizar"), (STAY, "Cancelar")],
            ),
            Question::Busy => dialog(
                &window,
                TD_WARNING_ICON,
                "Ainda há uma atividade em andamento",
                "Finalize a partida, a chamada ou salve suas alterações antes de atualizar. Ao sair agora, o que não foi salvo será perdido.",
                &[(STAY, "Continuar no aplicativo"), (LEAVE, "Sair sem atualizar")],
            ),
        };
        match pressed {
            PROCEED => Answer::Proceed,
            LEAVE => Answer::LeaveWithoutUpdating,
            _ => Answer::Stay,
        }
    }

    fn known(&mut self) -> Holds {
        lock(&self.updater.activity).holds(self.updater.now())
    }

    /// A página também precisa parar: o WebView2 roda em outro processo e pode guardar o foco do teclado. O aviso só parte daqui;
    /// quem confirma é a resposta dela à próxima pergunta.
    fn freeze(&mut self, on: bool) -> bool {
        self.updater.frozen.store(on, Ordering::SeqCst);
        lock(&self.updater.activity).freeze(on);
        let Some(window) = self.app.get_webview_window(MAIN_WINDOW) else { return false };
        // As auxiliares mostram conteúdo da mesma página: param junto.
        let others = auxiliary::all(self.app).iter().all(|other| other.set_enabled(!on).is_ok());
        let enabled = window.set_enabled(!on);
        let told = window.eval(format!("window.dispatchEvent(new CustomEvent('dndicas-desktop-freeze', {{ detail: {on} }}))"));
        if !on {
            let _ = window.set_focus();
        }
        enabled.is_ok() && told.is_ok() && (others || !on)
    }

    fn waiting(&mut self) {
        if let Some(window) = self.app.get_webview_window(MAIN_WINDOW) {
            let _ = window.eval("window.dispatchEvent(new CustomEvent('dndicas-desktop-waiting'))");
        }
    }

    fn pause(&mut self) {
        thread::sleep(ANSWER_STEP);
    }

    fn clock(&mut self) -> u64 {
        wall()
    }

    fn save(&mut self, latest: &dyn Fn() -> Saved) -> bool {
        self.updater.store.save(latest).is_ok()
    }

    fn install(&mut self, release: &Release, mode: Mode, started: u64) -> Result<(), Failure> {
        let package = lock(&self.updater.package);
        let Some((_, bytes)) = package.as_ref().filter(|(version, _)| *version == release.version) else { return Err(Failure::Installer) };
        let distribution = lock(&self.updater.updates).distribution().cloned().ok_or(Failure::Installer)?;
        save(self.app);
        // O plugin confere de novo a assinatura e a versão assinada antes de abrir o instalador, e então encerra o processo.
        self.app
            .updater_builder()
            .pubkey(distribution.key)
            .installer_args([format!("{MARK_ARGUMENT}{started}")])
            .endpoints(vec![distribution.manifest])
            .and_then(|builder| builder.target(PLATFORM).restart_after_install(mode == Mode::Now).build())
            .and_then(|updater| updater.restore_update(release.raw.clone()))
            .map_err(|_| Failure::Installer)?
            .ok_or(Failure::Installer)?
            .install(bytes)
            .map_err(|_| Failure::Installer)
    }
}

/// Botão escolhido; o primeiro é o padrão. Fechar a pergunta, ou ela não abrir, devolve um número que não é de nenhum botão.
fn dialog(window: &WebviewWindow, icon: PCWSTR, heading: &str, text: &str, buttons: &[(i32, &str)]) -> i32 {
    let [title, heading, text] = [channel().title(), heading, text].map(HSTRING::from);
    let labels: Vec<HSTRING> = buttons.iter().map(|(_, label)| HSTRING::from(*label)).collect();
    let options: Vec<TASKDIALOG_BUTTON> = buttons
        .iter()
        .zip(&labels)
        .map(|((id, _), label)| TASKDIALOG_BUTTON { nButtonID: *id, pszButtonText: PCWSTR(label.as_ptr()) })
        .collect();
    let config = TASKDIALOGCONFIG {
        cbSize: size_of::<TASKDIALOGCONFIG>() as u32,
        hwndParent: window.hwnd().unwrap_or_default(),
        dwFlags: TDF_ALLOW_DIALOG_CANCELLATION | TDF_POSITION_RELATIVE_TO_WINDOW,
        pszWindowTitle: PCWSTR(title.as_ptr()),
        Anonymous1: TASKDIALOGCONFIG_0 { pszMainIcon: icon },
        pszMainInstruction: PCWSTR(heading.as_ptr()),
        pszContent: PCWSTR(text.as_ptr()),
        cButtons: options.len() as u32,
        pButtons: options.as_ptr(),
        nDefaultButton: buttons[0].0,
        ..Default::default()
    };
    let mut pressed = 0;
    // Todos os textos apontados por `config` vivem até o fim da função.
    unsafe { TaskDialogIndirect(&config, Some(&mut pressed), None, None) }.map_or(0, |()| pressed)
}
