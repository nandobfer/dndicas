//! Luz: as paredes entram quando mudam, as fontes uma vez por quadro, e cada recorte sai inteiro num buffer. Nada é pedido por pixel.

use std::cell::RefCell;

use meridiano_core::light::{Area, Field, Lamp, Painter, Tone, CHANNELS};
use meridiano_core::{Point, Rotation, Segment, SpatialIndex};

/// Números por parede: `ax, ay, bx, by`.
pub const LIGHT_SEGMENT: usize = 4;
/// Números por fonte: `x, y, raio, luz plena, intensidade, r, g, b, cos, sen, cosseno de meia abertura, volta toda`.
pub const LAMP: usize = 12;
/// Teto da entrada, com folga sobre os 2.500 trechos de parede e os tokens de uma mesa.
const MAX_LEN: usize = 1 << 16;
/// Pontos por recorte. O maior bloco da mesa tem 65.536.
const MAX_AREA: u64 = 1 << 20;
const MAX_SIDE: u32 = 1 << 16;
const FAR: f64 = 1e12;

struct State {
    input: Vec<f64>,
    walls: Option<SpatialIndex>,
    fields: Vec<Field>,
    tone: Option<Tone>,
    painter: Option<Painter>,
    pixels: Vec<u8>,
    channels: Vec<f32>,
    /// Fontes e paredes que o último recorte usou.
    reached: [u32; 2],
}
impl State {
    const EMPTY: Self = Self {
        input: Vec::new(),
        walls: None,
        fields: Vec::new(),
        tone: None,
        painter: None,
        pixels: Vec::new(),
        channels: Vec::new(),
        reached: [0; 2],
    };
    fn reach(&mut self, area: &Area) {
        let near = || self.fields.iter().filter(|f| f.touches(area));
        self.reached = [near().count() as u32, near().map(Field::walls).sum::<usize>() as u32];
    }
}

thread_local! {
    static STATE: RefCell<State> = const { RefCell::new(State::EMPTY) };
}

fn near(values: &[f64]) -> bool {
    values.iter().all(|n| n.abs() <= FAR)
}
fn lamp(n: &[f64; LAMP]) -> Lamp {
    Lamp {
        origin: Point::new(n[0], n[1]),
        radius: n[2],
        bright: n[3],
        power: n[4],
        color: [n[5], n[6], n[7]],
        facing: Rotation { cos: n[8], sin: n[9] },
        cone: (n[11] == 0.0).then_some(n[10]),
    }
}
fn area(x: f64, y: f64, width: u32, height: u32, step: u32) -> Option<Area> {
    let area = Area { x, y, width, height, step };
    let sides = [width, height, step].iter().all(|n| (1..=MAX_SIDE).contains(n));
    // Em `u64`: no WASM, `usize` tem 32 bits e 65.536 × 65.536 daria zero.
    (near(&[x, y]) && sides && area.columns() as u64 * area.rows() as u64 <= MAX_AREA).then_some(area)
}
/// Só cresce: o mesmo espaço serve a todos os recortes.
fn room<T: Copy>(buffer: &mut Vec<T>, len: usize, blank: T) -> &mut [T] {
    if buffer.len() < len {
        buffer.reserve_exact(len - buffer.len());
        buffer.resize(len, blank);
    }
    &mut buffer[..len]
}

/// Garante espaço para `len` números e devolve onde escrevê-los. Zero se for demais. O endereço vale até o próximo pedido maior.
#[no_mangle]
pub extern "C" fn meridiano_light_buffer(len: u32) -> *mut f64 {
    let len = len as usize;
    if len > MAX_LEN {
        return std::ptr::null_mut();
    }
    STATE.with_borrow_mut(|state| room(&mut state.input, len, 0.0).as_mut_ptr())
}

/// Troca as paredes pelas `count` escritas na entrada e descarta as fontes. Recusadas, não sobra nenhuma.
#[no_mangle]
pub extern "C" fn meridiano_light_walls(count: u32) -> i32 {
    STATE.with_borrow_mut(|state| {
        state.fields.clear();
        let values = (count as usize).checked_mul(LIGHT_SEGMENT).and_then(|len| state.input.get(..len)).filter(|values| near(values));
        state.walls = values.map(|values| {
            let segment = |n: &[f64; LIGHT_SEGMENT]| Segment::new(Point::new(n[0], n[1]), Point::new(n[2], n[3]));
            SpatialIndex::new(values.as_chunks::<LIGHT_SEGMENT>().0.iter().map(segment).collect())
        });
        i32::from(state.walls.is_some())
    })
}

/// Troca as fontes pelas `count` escritas na entrada, na ordem em que se somam. Recusadas, não sobra nenhuma.
#[no_mangle]
pub extern "C" fn meridiano_light_lamps(count: u32) -> i32 {
    STATE.with_borrow_mut(|state| {
        let mut held = std::mem::take(&mut state.fields).into_iter();
        let Some(walls) = &state.walls else { return 0 };
        let Some(values) = (count as usize).checked_mul(LAMP).and_then(|len| state.input.get(..len)) else { return 0 };
        let lamps = values.as_chunks::<LAMP>().0;
        if !near(values) || lamps.iter().any(|n| n[2] < 0.0) {
            return 0;
        }
        state.fields.extend(lamps.iter().map(|n| {
            let lamp = lamp(n);
            // Mover uma fonte não refaz as sombras das outras.
            held.next().filter(|field| *field.lamp() == lamp).unwrap_or_else(|| Field::new(lamp, walls))
        }));
        1
    })
}

#[no_mangle]
pub extern "C" fn meridiano_light_tone(base: f64, level: f64, floor: f64, r: f64, g: f64, b: f64) -> i32 {
    STATE.with_borrow_mut(|state| {
        let valid = near(&[base, level, floor, r, g, b]) && level > 0.0 && floor > 0.0;
        state.tone = valid.then_some(Tone { base, level, floor, color: [r, g, b] });
        i32::from(valid)
    })
}

/// Fatores RGBA do recorte para quem conduz: um byte por canal, uma linha depois da outra. Zero se falta configuração ou se a entrada não
/// serve. O endereço vale até o próximo recorte.
#[no_mangle]
pub extern "C" fn meridiano_light_master(x: f64, y: f64, width: u32, height: u32, step: u32) -> *const u8 {
    STATE.with_borrow_mut(|state| {
        let (Some(tone), Some(area), true) = (state.tone, area(x, y, width, height, step), state.walls.is_some()) else {
            return std::ptr::null();
        };
        state.reach(&area);
        let out = room(&mut state.pixels, area.columns() * area.rows() * 4, 0);
        state.painter.get_or_insert_default().master(&state.fields, &tone, &area, out);
        out.as_ptr()
    })
}

/// Mistura das fontes no recorte, sem ambiente nem piso: `CHANNELS` números de precisão simples por ponto.
#[no_mangle]
pub extern "C" fn meridiano_light_channels(x: f64, y: f64, width: u32, height: u32, step: u32) -> *const f32 {
    STATE.with_borrow_mut(|state| {
        let (Some(area), true) = (area(x, y, width, height, step), state.walls.is_some()) else { return std::ptr::null() };
        state.reach(&area);
        let out = room(&mut state.channels, area.columns() * area.rows() * CHANNELS, 0.0);
        state.painter.get_or_insert_default().channels(&state.fields, &area, out);
        out.as_ptr()
    })
}

/// Tamanho do último recorte: 0 devolve as fontes que o alcançam, 1 as paredes ao alcance delas.
#[no_mangle]
pub extern "C" fn meridiano_light_reached(what: u32) -> u32 {
    STATE.with_borrow(|state| state.reached.get(what as usize).copied().unwrap_or(0))
}

/// Solta paredes, fontes e recortes. A entrada fica: a página pode guardar o endereço dela.
#[no_mangle]
pub extern "C" fn meridiano_light_clear() {
    STATE.with_borrow_mut(|state| *state = State { input: std::mem::take(&mut state.input), ..State::EMPTY });
}
