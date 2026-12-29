//! Políticas do Dndicas Desktop, puras e testáveis em qualquer sistema. O Tauri e o Windows ficam em `platform`, que é do executável:
//! assim os testes não carregam o WebView2.

pub mod audio;
pub mod auth;
pub mod cache;
pub mod contracts;
pub mod diagnostics;
pub mod native_engine;
pub mod navigation;
pub mod scope;
pub mod update;
pub mod window;
pub mod windows;
