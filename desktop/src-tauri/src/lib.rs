//! Dndicas Desktop. As políticas ficam em módulos puros, testáveis em qualquer sistema; só `platform` conhece o Tauri e o Windows.

pub mod auth;
pub mod contracts;
pub mod diagnostics;
pub mod navigation;
pub mod scope;
pub mod window;

#[cfg(windows)]
pub mod platform;
