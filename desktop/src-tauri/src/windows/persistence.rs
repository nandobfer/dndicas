//! Organização das janelas por conta, campanha e papel. Só metadados: nenhum título, texto ou rascunho entra aqui.

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::{layout::SavedPlacement, valid_key, Kind};

pub const VERSION: u64 = 1;
pub const MAX_CONTEXTS: usize = 24;
pub const MAX_WINDOWS: usize = 24;
/// Os limites de `sheet-scale.ts`.
pub const ZOOM: std::ops::RangeInclusive<f64> = 0.25..=2.0;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedWindow {
    pub key: String,
    pub kind: Kind,
    /// Reabre destacada na próxima vez.
    pub detached: bool,
    /// Zoom manual da ficha. Sem valor, ela acompanha a janela.
    #[serde(default)]
    pub zoom: Option<f64>,
    #[serde(default)]
    pub placement: Option<SavedPlacement>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
struct Context {
    key: String,
    /// De trás para a frente: a última é a que estava em uso.
    windows: Vec<SavedWindow>,
}

/// Do contexto usado há mais tempo ao mais recente.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Layouts {
    contexts: Vec<Context>,
}

fn read_window(value: &Value) -> Option<SavedWindow> {
    let mut value = value.clone();
    // Uma posição corrompida não derruba a janela: ela abre na posição padrão.
    let placement =
        value.as_object_mut()?.remove("placement").and_then(|placement| serde_json::from_value::<SavedPlacement>(placement).ok());
    let mut window: SavedWindow = serde_json::from_value(value).ok()?;
    window.placement = placement.filter(SavedPlacement::valid);
    window.zoom = window.zoom.filter(|zoom| ZOOM.contains(zoom));
    valid_key(&window.key).then_some(window)
}

impl Layouts {
    /// Ignora uma a uma as entradas inválidas. Arquivo de outra versão começa vazio.
    pub fn read(text: &str) -> Self {
        let Ok(file) = serde_json::from_str::<Value>(text) else { return Self::default() };
        if file["version"].as_u64() != Some(VERSION) {
            return Self::default();
        }
        let mut layouts = Self::default();
        for context in file["contexts"].as_array().into_iter().flatten() {
            let Some(key) = context["key"].as_str().filter(|key| valid_key(key)) else { continue };
            for window in context["windows"].as_array().into_iter().flatten().filter_map(read_window) {
                layouts.keep(key, window);
            }
        }
        layouts
    }

    pub fn write(&self) -> String {
        serde_json::json!({ "version": VERSION, "contexts": self.contexts }).to_string()
    }

    pub fn windows(&self, context: &str) -> &[SavedWindow] {
        self.contexts.iter().find(|saved| saved.key == context).map_or(&[], |saved| &saved.windows)
    }

    pub fn window(&self, context: &str, key: &str) -> Option<&SavedWindow> {
        self.windows(context).iter().find(|window| window.key == key)
    }

    /// Grava a janela como a mais recente do contexto, que também passa a ser o mais recente.
    pub fn keep(&mut self, context: &str, window: SavedWindow) {
        let mut saved = match self.contexts.iter().position(|saved| saved.key == context) {
            Some(index) => self.contexts.remove(index),
            None => Context { key: context.to_owned(), windows: Vec::new() },
        };
        saved.windows.retain(|other| other.key != window.key);
        saved.windows.push(window);
        let extra = saved.windows.len().saturating_sub(MAX_WINDOWS);
        saved.windows.drain(..extra);
        self.contexts.push(saved);
        let extra = self.contexts.len().saturating_sub(MAX_CONTEXTS);
        self.contexts.drain(..extra);
    }

    /// Muda uma janela já gravada sem alterar a ordem. `false` quando ela não existe.
    pub fn change(&mut self, context: &str, key: &str, change: impl FnOnce(&mut SavedWindow)) -> bool {
        let saved = self.contexts.iter_mut().find(|saved| saved.key == context);
        let Some(window) = saved.and_then(|saved| saved.windows.iter_mut().find(|window| window.key == key)) else { return false };
        change(window);
        true
    }

    pub fn reset(&mut self, context: &str) {
        self.contexts.retain(|saved| saved.key != context);
    }
}
