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
    ])))
    .expect("configuração do Tauri inválida");
}
