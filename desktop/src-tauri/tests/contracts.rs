use dndicas_desktop::contracts::{authorize, Caller, DesktopInfo, Refusal, Signal, CAPABILITIES, MAIN_WINDOW};
use dndicas_desktop::scope::AppScope;
use dndicas_desktop::update::{channel::Channel, Request};
use dndicas_desktop::windows::{Control, Kind};
use url::Url;

const COMMANDS: [&str; 30] = [
    "desktop_retry",
    "desktop_info",
    "desktop_external_auth",
    "desktop_external_auth_end",
    "desktop_external_link",
    "desktop_diagnostics",
    "desktop_diagnostics_mark",
    "desktop_window_prepare",
    "desktop_window_control",
    "desktop_window_saved",
    "desktop_window_save",
    "desktop_window_reset",
    "desktop_window_leave",
    "desktop_audio_register",
    "desktop_audio_unregister",
    "desktop_audio_status",
    "desktop_update_status",
    "desktop_update_check",
    "desktop_update_activity",
    "desktop_update_request",
    "desktop_update_cancel_schedule",
    "desktop_update_cancel_exit",
    "desktop_update_acknowledge",
    "desktop_cache_find",
    "desktop_cache_read",
    "desktop_cache_write",
    "desktop_cache_forget",
    "desktop_cache_clear",
    "desktop_cache_status",
    "desktop_engine_plan",
];

#[test]
fn informa_contrato_e_capacidades_sem_dados_do_aparelho() {
    let info = serde_json::to_value(DesktopInfo::current(Channel::Beta, "0.3.0-beta.1".into())).unwrap();
    let mut keys: Vec<_> = info.as_object().unwrap().keys().cloned().collect();
    keys.sort();
    assert_eq!(keys, ["arch", "capabilities", "channel", "contract", "platform", "version"]);
    assert_eq!(info["contract"], 1);
    assert_eq!(info["channel"], "beta");
    assert_eq!(info["version"], "0.3.0-beta.1");
    assert_eq!(info["capabilities"], serde_json::json!(CAPABILITIES));
}

#[test]
fn cada_comando_exige_a_janela_e_a_pagina_dele() {
    let scope = AppScope::parse("https://dndicas.com.br").unwrap();
    let site = Url::parse("https://dndicas.com.br/campanhas").unwrap();
    let local = Url::parse("http://tauri.localhost/index.html").unwrap();
    let other = Url::parse("https://dndicas.com.br.exemplo.com/").unwrap();
    assert_eq!(authorize(&scope, MAIN_WINDOW, &site, Caller::Site), Ok(()));
    assert_eq!(authorize(&scope, MAIN_WINDOW, &local, Caller::Bootstrap), Ok(()));
    for (window, page, caller) in [
        (MAIN_WINDOW, &local, Caller::Site),
        (MAIN_WINDOW, &site, Caller::Bootstrap),
        (MAIN_WINDOW, &other, Caller::Site),
        (MAIN_WINDOW, &other, Caller::Bootstrap),
        ("outra", &site, Caller::Site),
        ("auxiliar-1", &site, Caller::Site),
    ] {
        assert_eq!(authorize(&scope, window, page, caller), Err(Refusal::Forbidden));
    }
}

#[test]
fn argumento_fora_do_contrato_nao_e_aceito() {
    assert_eq!(serde_json::from_str::<Signal>("\"table-usable\"").unwrap(), Signal::TableUsable);
    for raw in ["\"TableUsable\"", "\"apagar-tudo\"", "1", "null"] {
        assert!(serde_json::from_str::<Signal>(raw).is_err(), "{raw}");
    }
    assert_eq!(serde_json::from_str::<Request>("\"install-now\"").unwrap(), Request::InstallNow);
    for raw in ["\"downgrade\"", r#"{"install-now":"https://exemplo.com/a.exe"}"#] {
        assert!(serde_json::from_str::<Request>(raw).is_err(), "{raw}");
    }
    for (raw, action) in
        [("\"ready\"", Control::Ready), ("\"focus\"", Control::Focus), ("\"close\"", Control::Close), ("\"failed\"", Control::Failed)]
    {
        assert_eq!(serde_json::from_str::<Control>(raw).unwrap(), action);
    }
    assert!(serde_json::from_str::<Control>("\"navigate\"").is_err());
    assert!(serde_json::from_str::<Kind>("\"map\"").is_err(), "o mapa não sai da janela principal");
    assert_eq!(serde_json::to_string(&Refusal::TooMany).unwrap(), r#"{"code":"too-many"}"#);
}

/// Compilação, registro e permissões precisam falar dos mesmos comandos; só a tela local tenta de novo.
#[test]
fn permissoes_cobrem_exatamente_os_comandos_registrados() {
    let build = include_str!("../build.rs");
    let platform = include_str!("../src/platform/windows.rs");
    let permissions = include_str!("../permissions/desktop.toml");
    let (site, bootstrap) = permissions.split_once("identifier = \"bootstrap\"").unwrap();
    for command in COMMANDS {
        assert!(build.contains(&format!("\"{command}\"")), "{command}");
        assert!(platform.contains(&format!("fn {command}(")), "{command}");
        let permission = format!("\"allow-{}\"", command.replace('_', "-"));
        assert_eq!(site.contains(&permission), command != "desktop_retry", "{command}");
        assert_eq!(bootstrap.contains(&permission), command == "desktop_retry", "{command}");
    }
    assert_eq!(platform.matches("#[tauri::command").count(), COMMANDS.len());
    assert_eq!(platform.matches("check(&window, &shell, Caller::").count(), COMMANDS.len());
    assert_eq!(permissions.matches("\"allow-").count(), COMMANDS.len());
}

/// O plugin de atalhos registraria qualquer tecla: a página só fala com os três comandos próprios.
#[test]
fn a_pagina_nao_alcanca_o_plugin_de_atalhos() {
    for text in [
        include_str!("../permissions/desktop.toml"),
        include_str!("../capabilities/bootstrap.json"),
        include_str!("../src/platform/windows.rs"),
    ] {
        assert!(!text.contains("global-shortcut:"));
    }
}

/// O plugin de atualização instala o que mandarem: a página só fala com os comandos próprios, sem endereço nem arquivo.
#[test]
fn a_pagina_nao_alcanca_o_plugin_de_atualizacao() {
    let platform = include_str!("../src/platform/windows.rs");
    for text in [include_str!("../permissions/desktop.toml"), include_str!("../capabilities/bootstrap.json"), platform] {
        assert!(!text.contains("\"updater:"));
    }
    let commands = platform.split_once("fn desktop_update_status").unwrap().1;
    for word in ["url:", "path:", "bytes:", "version:", "key:", "channel:"] {
        assert!(!commands.contains(word), "{word}");
    }
    let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
    assert_eq!(conf["identifier"], Channel::Test.identifier());
    assert_eq!(conf["plugins"]["updater"], serde_json::json!({ "pubkey": "", "requireSignedVersion": true }));
    assert_eq!(conf["bundle"]["windows"]["allowDowngrades"], false);
}
