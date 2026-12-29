#[allow(dead_code)]
#[path = "src/update/channel.rs"]
mod channel;
#[allow(dead_code)]
#[path = "src/scope.rs"]
mod scope;

const DEFAULT_URL: &str = "https://dndicas.com.br";

fn main() {
    println!("cargo:rerun-if-env-changed=DNDICAS_DESKTOP_URL");
    let url = std::env::var("DNDICAS_DESKTOP_URL").ok().filter(|url| !url.trim().is_empty()).unwrap_or_else(|| DEFAULT_URL.into());
    if let Err(reason) = scope::AppScope::parse(&url) {
        panic!("DNDICAS_DESKTOP_URL: {reason}");
    }
    println!("cargo:rustc-env=DNDICAS_DESKTOP_URL={}", url.trim());

    // Canal e atualizador também são definidos só na compilação. Sem nada, é a versão de teste sem atualizador.
    let [code, key, address] = ["DNDICAS_DESKTOP_CHANNEL", "DNDICAS_DESKTOP_UPDATE_KEY", "DNDICAS_DESKTOP_UPDATE_URL"].map(|name| {
        println!("cargo:rerun-if-env-changed={name}");
        std::env::var(name).unwrap_or_default().trim().to_string()
    });
    let code = if code.is_empty() { channel::Channel::Test.code().to_string() } else { code };
    if let Err(reason) = channel::Distribution::parse(&code, &key, &address) {
        panic!("distribuição do Dndicas Desktop: {reason}");
    }
    println!("cargo:rustc-env=DNDICAS_DESKTOP_CHANNEL={code}");
    println!("cargo:rustc-env=DNDICAS_DESKTOP_UPDATE_KEY={key}");
    println!("cargo:rustc-env=DNDICAS_DESKTOP_UPDATE_URL={address}");

    // Declarar os comandos faz o Tauri negar todos por padrão. Quem libera é `permissions/desktop.toml`.
    #[cfg(windows)]
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(&[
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
    ])))
    .expect("configuração do Tauri inválida");
}
