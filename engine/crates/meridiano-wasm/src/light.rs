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

/// Um conjunto de paredes com o que se calcula sobre ele. O mestre e a visão do jogador têm cada um o seu: um não troca a geometria do outro.
pub(crate) struct State {
    input: Vec<f64>,
    walls: Option<SpatialIndex>,
    pub(crate) fields: Vec<Field>,
    /// Observadores, na mesma forma das fontes. Só a visão usa.
    pub(crate) eyes: Vec<Field>,
    tone: Option<Tone>,
    painter: Option<Painter>,
    /// Um byte por canal da luz do mestre, ou por ponto da visão.
    pub(crate) pixels: Vec<u8>,
    channels: Vec<f32>,
    /// Fontes e paredes que o último recorte usou.
    reached: [u32; 2],
}
impl State {
    pub(crate) const EMPTY: Self = Self {
        input: Vec::new(),
        walls: None,
        fields: Vec::new(),
        eyes: Vec::new(),
        tone: None,
        painter: None,
        pixels: Vec::new(),
        channels: Vec::new(),
        reached: [0; 2],
    };
    #[inline(never)]
    fn reach(&mut self, area: &Area) {
        let mut reached = [0; 2];
        for field in self.eyes.iter().chain(&self.fields).filter(|f| f.touches(area)) {
            reached = [reached[0] + 1, reached[1] + field.walls() as u32];
        }
        self.reached = reached;
    }
    pub(crate) fn reached(&self, what: u32) -> u32 {
        self.reached.get(what as usize).copied().unwrap_or(0)
    }
    pub(crate) fn buffer(&mut self, len: u32) -> *mut f64 {
        let len = len as usize;
        if len > MAX_LEN {
            return std::ptr::null_mut();
        }
        room(&mut self.input, len, 0.0).as_mut_ptr()
    }
    #[inline(never)]
    pub(crate) fn walls(&mut self, count: u32) -> i32 {
        empty(&mut self.fields);
        empty(&mut self.eyes);
        let values = (count as usize).checked_mul(LIGHT_SEGMENT).and_then(|len| self.input.get(..len)).filter(|values| near(values));
        self.walls = values.map(|values| {
            let segment = |n: &[f64; LIGHT_SEGMENT]| Segment::new(Point::new(n[0], n[1]), Point::new(n[2], n[3]));
            SpatialIndex::new(values.as_chunks::<LIGHT_SEGMENT>().0.iter().map(segment).collect())
        });
        i32::from(self.walls.is_some())
    }
    /// Troca as fontes ou, com `eyes`, os observadores.
    #[inline(never)]
    pub(crate) fn place(&mut self, count: u32, eyes: bool) -> i32 {
        let list = if eyes { &mut self.eyes } else { &mut self.fields };
        let mut held = std::mem::take(list).into_iter();
        let Some(walls) = &self.walls else { return 0 };
        let Some(values) = (count as usize).checked_mul(LAMP).and_then(|len| self.input.get(..len)) else { return 0 };
        let lamps = values.as_chunks::<LAMP>().0;
        if !near(values) || lamps.iter().any(|n| n[2] < 0.0) {
            return 0;
        }
        list.extend(lamps.iter().map(|n| {
            let lamp = lamp(n);
            // Mover uma fonte não refaz as sombras das outras.
            held.next().filter(|field| *field.lamp() == lamp).unwrap_or_else(|| Field::new(lamp, walls))
        }));
        1
    }
    /// Mistura das fontes no recorte. Com `sight`, só onde os observadores alcançam, e o que cada ponto é para eles fica em `pixels`.
    #[inline(never)]
    pub(crate) fn mix(&mut self, x: f64, y: f64, width: u32, height: u32, step: u32, sight: bool) -> *const f32 {
        let (Some(area), true) = (area(x, y, width, height, step), self.walls.is_some()) else { return std::ptr::null() };
        self.reach(&area);
        let points = area.columns() * area.rows();
        let painter = self.painter.get_or_insert_default();
        let seen = if sight {
            let seen = room(&mut self.pixels, points, 0);
            painter.sight(&self.eyes, &area, seen);
            Some(&*seen)
        } else {
            None
        };
        let out = room(&mut self.channels, points * CHANNELS, 0.0);
        painter.channels(&self.fields, &area, seen, out);
        out.as_ptr()
    }
    pub(crate) fn clear(&mut self) {
        // Campo a campo, menos a entrada: um `State` novo por cima pesa no binário. Campo novo em `State` entra aqui.
        self.walls = None;
        empty(&mut self.fields);
        empty(&mut self.eyes);
        self.tone = None;
        self.painter = None;
        self.pixels = Vec::new();
        self.channels = Vec::new();
        self.reached = [0; 2];
    }
}

thread_local! {
    /// O do mestre e o da visão.
    static STATES: [RefCell<State>; 2] = const { [RefCell::new(State::EMPTY), RefCell::new(State::EMPTY)] };
}
pub(crate) fn with<T>(sight: bool, run: impl FnOnce(&mut State) -> T) -> T {
    STATES.with(|states| run(&mut states[usize::from(sight)].borrow_mut()))
}

/// Uma cópia só no binário: cada `drop` de campos embutido pesa no limite de tamanho.
#[inline(never)]
fn empty(fields: &mut Vec<Field>) {
    *fields = Vec::new();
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
    with(false, |state| state.buffer(len))
}

/// Troca as paredes pelas `count` escritas na entrada e descarta as fontes. Recusadas, não sobra nenhuma.
#[no_mangle]
pub extern "C" fn meridiano_light_walls(count: u32) -> i32 {
    with(false, |state| state.walls(count))
}

/// Troca as fontes pelas `count` escritas na entrada, na ordem em que se somam. Recusadas, não sobra nenhuma.
#[no_mangle]
pub extern "C" fn meridiano_light_lamps(count: u32) -> i32 {
    with(false, |state| state.place(count, false))
}

#[no_mangle]
pub extern "C" fn meridiano_light_tone(base: f64, level: f64, floor: f64, r: f64, g: f64, b: f64) -> i32 {
    with(false, |state| {
        let valid = near(&[base, level, floor, r, g, b]) && level > 0.0 && floor > 0.0;
        state.tone = valid.then_some(Tone { base, level, floor, color: [r, g, b] });
        i32::from(valid)
    })
}

/// Fatores RGBA do recorte para quem conduz: um byte por canal, uma linha depois da outra. Zero se falta configuração ou se a entrada não
/// serve. O endereço vale até o próximo recorte.
#[no_mangle]
pub extern "C" fn meridiano_light_master(x: f64, y: f64, width: u32, height: u32, step: u32) -> *const u8 {
    with(false, |state| {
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
    with(false, |state| state.mix(x, y, width, height, step, false))
}

/// Tamanho do último recorte: 0 devolve as fontes que o alcançam, 1 as paredes ao alcance delas.
#[no_mangle]
pub extern "C" fn meridiano_light_reached(what: u32) -> u32 {
    with(false, |state| state.reached(what))
}

/// Solta paredes, fontes e recortes. A entrada fica: a página pode guardar o endereço dela.
#[no_mangle]
pub extern "C" fn meridiano_light_clear() {
    with(false, State::clear);
}
