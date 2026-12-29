#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(windows)]
fn main() {
    dndicas_desktop::platform::windows::run();
}

#[cfg(not(windows))]
fn main() {
    eprintln!("O Dndicas Desktop existe apenas para Windows x64 nesta versão.");
    std::process::exit(1);
}
