//! Planejamento de regiões pelo mesmo núcleo do WASM, fora da página. A página só o usa adiantado: nenhum quadro espera por ele.

use std::time::Instant;

use meridiano_core::map::{Plan, View};
use serde::{Deserialize, Serialize};

use crate::contracts::Refusal;

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct MapView {
    pub width: f64,
    pub height: f64,
    pub x: f64,
    pub y: f64,
    pub zoom: f64,
    pub view_width: f64,
    pub view_height: f64,
    pub density: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MapPlan {
    pub level: u32,
    pub visible: usize,
    /// Coluna, linha, x, y, largura e altura.
    pub regions: Vec<[f64; 6]>,
    /// Só o cálculo, em microssegundos.
    pub compute_us: f64,
}

pub fn plan(view: MapView, previous: Option<u32>) -> Result<MapPlan, Refusal> {
    let MapView { width, height, x, y, zoom, view_width, view_height, density } = view;
    let mut plan = Plan::new();
    let start = Instant::now();
    let valid = plan.update(&View { width, height, x, y, zoom, view_width, view_height, density }, previous);
    let compute_us = start.elapsed().as_nanos() as f64 / 1000.0;
    if !valid {
        return Err(Refusal::Invalid);
    }
    let regions = plan.regions().iter().map(|region| [region.col, region.row, region.x, region.y, region.width, region.height]).collect();
    Ok(MapPlan { level: plan.level, visible: plan.visible, regions, compute_us })
}
