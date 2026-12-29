//! Posição das janelas auxiliares em vários monitores. O que se guarda é lógico e relativo à área útil do monitor; a escala é a de agora.

use serde::{Deserialize, Serialize};

use crate::window::Area;

pub const MIN_WIDTH: f64 = 360.0;
pub const MIN_HEIGHT: f64 = 280.0;
const MAX_SIDE: f64 = 20_000.0;

#[derive(Debug, Clone, PartialEq)]
pub struct Monitor {
    pub name: Option<String>,
    /// Área útil em px físicos, sem a barra de tarefas. Pode ter coordenadas negativas.
    pub work: Area,
    pub scale: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedPlacement {
    pub monitor: Option<String>,
    /// Área útil do monitor na gravação. O Windows pode trocar os nomes dos monitores entre uma sessão e outra.
    pub work: Area,
    /// Distância lógica até o canto da área útil.
    pub x: f64,
    pub y: f64,
    /// Tamanho lógico do conteúdo.
    pub width: f64,
    pub height: f64,
    pub maximized: bool,
}

/// Bordas e título, em px físicos: o tamanho gravado é o do conteúdo, mas quem precisa caber na tela é a janela inteira.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Frame {
    pub width: u32,
    pub height: u32,
}

impl SavedPlacement {
    pub fn valid(&self) -> bool {
        let side = |value: f64, min: f64| value.is_finite() && (min..=MAX_SIDE).contains(&value);
        side(self.width, MIN_WIDTH)
            && side(self.height, MIN_HEIGHT)
            && self.x.is_finite()
            && self.y.is_finite()
            && self.monitor.as_ref().is_none_or(|name| name.len() <= 200)
    }
}

fn usable(monitor: &Monitor) -> bool {
    monitor.work.width > 0 && monitor.work.height > 0 && monitor.scale.is_finite() && monitor.scale > 0.0
}

/// Monitor em que a maior parte da janela está. Fora de todos, `None`.
pub fn monitor_of<'a>(area: &Area, monitors: &'a [Monitor]) -> Option<&'a Monitor> {
    monitors.iter().filter(|monitor| usable(monitor) && area.overlap(&monitor.work) > 0).max_by_key(|monitor| area.overlap(&monitor.work))
}

/// `area`: canto da janela e tamanho do conteúdo, em px físicos.
pub fn capture(area: Area, maximized: bool, monitor: &Monitor) -> SavedPlacement {
    let logical = |value: f64| value / monitor.scale;
    SavedPlacement {
        monitor: monitor.name.clone(),
        work: monitor.work,
        x: logical(f64::from(area.x) - f64::from(monitor.work.x)),
        y: logical(f64::from(area.y) - f64::from(monitor.work.y)),
        width: logical(f64::from(area.width)),
        height: logical(f64::from(area.height)),
        maximized,
    }
}

fn recognize<'a>(saved: &SavedPlacement, monitors: &'a [Monitor]) -> Option<&'a Monitor> {
    let named = |monitor: &&Monitor| saved.monitor.is_some() && monitor.name == saved.monitor;
    let same = |monitor: &&Monitor| monitor.work == saved.work;
    let find = |wanted: &dyn Fn(&&Monitor) -> bool| monitors.iter().filter(|monitor| usable(monitor)).find(|monitor| wanted(monitor));
    find(&|monitor| named(monitor) && same(monitor)).or_else(|| find(&same)).or_else(|| find(&named))
}

/// Área em px físicos numa tela ligada agora: a salva ou, sem ela, o centro do monitor da janela principal.
pub fn resolve(saved: &SavedPlacement, monitors: &[Monitor], main: Option<&Area>, frame: Frame) -> Option<Area> {
    if !saved.valid() {
        return None;
    }
    let known = recognize(saved, monitors);
    let monitor =
        known.or_else(|| main.and_then(|area| monitor_of(area, monitors))).or_else(|| monitors.iter().find(|monitor| usable(monitor)))?;
    let work = monitor.work;
    let physical = |value: f64| (value * monitor.scale).round();
    let width = (physical(saved.width) as u32).min(work.width.saturating_sub(frame.width)).max(1);
    let height = (physical(saved.height) as u32).min(work.height.saturating_sub(frame.height)).max(1);
    let place = |offset: f64, start: i32, available: u32, length: u32| {
        let room = i64::from(available.saturating_sub(length));
        let wanted = if known.is_some() { physical(offset) as i64 } else { room / 2 };
        (i64::from(start) + wanted.clamp(0, room)) as i32
    };
    Some(Area {
        x: place(saved.x, work.x, work.width, width + frame.width),
        y: place(saved.y, work.y, work.height, height + frame.height),
        width,
        height,
    })
}
