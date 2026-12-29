//! Visão do jogador: paredes, observadores e luzes entram quando mudam, e cada recorte sai com o que cada ponto é para eles e com a mistura
//! das luzes. O estado é outro [`State`] da luz, com a geometria autorizada de uma perspectiva só.
//!
//! Um observador ocupa [`crate::LAMP`] números, na mesma ordem de uma fonte: o alcance da visão no escuro entra no lugar da luz plena, e
//! intensidade e cor são ignoradas.

use std::cell::RefCell;

use crate::light::State;

thread_local! {
    static STATE: RefCell<State> = const { RefCell::new(State::EMPTY) };
}

/// Como [`crate::meridiano_light_buffer`].
#[no_mangle]
pub extern "C" fn meridiano_sight_buffer(len: u32) -> *mut f64 {
    STATE.with_borrow_mut(|state| state.buffer(len))
}

/// Troca as paredes e descarta observadores e luzes.
#[no_mangle]
pub extern "C" fn meridiano_sight_walls(count: u32) -> i32 {
    STATE.with_borrow_mut(|state| state.walls(count))
}

/// Troca as luzes ou, com `eyes`, os observadores. Recusados, não sobra nenhum.
#[no_mangle]
pub extern "C" fn meridiano_sight_place(count: u32, eyes: u32) -> i32 {
    STATE.with_borrow_mut(|state| state.place(count, eyes != 0))
}

/// Mistura das luzes nos pontos alcançados, como em [`crate::meridiano_light_channels`]. Zero se a entrada não serve. Vale até o próximo
/// recorte, junto com [`meridiano_sight_mask`].
#[no_mangle]
pub extern "C" fn meridiano_sight_area(x: f64, y: f64, width: u32, height: u32, step: u32) -> *const f32 {
    STATE.with_borrow_mut(|state| state.mix(x, y, width, height, step, true))
}

/// O último recorte, com um byte por ponto: 0 oculto, 1 alcançado, 2 alcançado pela visão no escuro.
#[no_mangle]
pub extern "C" fn meridiano_sight_mask() -> *const u8 {
    STATE.with_borrow(|state| state.pixels.as_ptr())
}

/// Tamanho do último recorte: 0 devolve observadores e luzes que o alcançam, 1 as paredes ao alcance deles.
#[no_mangle]
pub extern "C" fn meridiano_sight_reached(what: u32) -> u32 {
    STATE.with_borrow(|state| state.reached(what))
}

/// Solta a perspectiva inteira. A entrada fica: a página pode guardar o endereço dela.
#[no_mangle]
pub extern "C" fn meridiano_sight_clear() {
    STATE.with_borrow_mut(State::clear);
}
