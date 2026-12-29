//! Colisão: as paredes entram uma vez e ficam indexadas até a próxima troca. As consultas só levam os tokens e os deslocamentos.

use std::cell::RefCell;

use meridiano_core::{valid_prefix, Body, Bounds, Point, Rotation, Segment, SpatialIndex};

/// Números por parede: `ax, ay, bx, by`.
pub const SEGMENT: usize = 4;
/// Números por token: `x, y, largura, altura, cos, sen, círculo`. O seno e o cosseno são os da rotação contrária.
pub const BODY: usize = 7;
/// Teto de um pedido. A mesa tem no máximo 2.500 trechos de parede; o resto é folga contra uma contagem corrompida.
const MAX_LEN: usize = 1 << 16;
/// Além disto as contas perdem a precisão que a decisão exige. O mundo da mesa vai até 1e8.
const FAR: f64 = 1e12;

struct State {
    /// Entrada escrita pela página. Só cresce, e é reaproveitada em toda consulta.
    input: Vec<f64>,
    walls: Option<SpatialIndex>,
}

thread_local! {
    static STATE: RefCell<State> = const { RefCell::new(State { input: Vec::new(), walls: None }) };
}

fn near(values: &[f64]) -> bool {
    values.iter().all(|n| n.abs() <= FAR)
}
fn point(n: &[f64]) -> Point {
    Point::new(n[0], n[1])
}
fn body(n: &[f64; BODY]) -> Body {
    Body { position: point(n), width: n[2], height: n[3], unturn: Rotation { cos: n[4], sin: n[5] }, circle: n[6] != 0.0 }
}

/// Garante espaço para `len` números e devolve onde escrevê-los. Zero se for demais. O endereço vale até o próximo pedido maior.
#[no_mangle]
pub extern "C" fn meridiano_collision_buffer(len: u32) -> *mut f64 {
    let len = len as usize;
    if len > MAX_LEN {
        return std::ptr::null_mut();
    }
    STATE.with_borrow_mut(|state| {
        if state.input.len() < len {
            state.input.reserve_exact(len - state.input.len());
            state.input.resize(len, 0.0);
        }
        state.input.as_mut_ptr()
    })
}

/// Troca as paredes pelas `count` escritas na entrada. Recusadas, não sobra nenhuma: consulta não usa geometria vencida.
#[no_mangle]
pub extern "C" fn meridiano_collision_load(count: u32) -> i32 {
    STATE.with_borrow_mut(|State { input, walls }| {
        *walls = (count as usize).checked_mul(SEGMENT).and_then(|len| input.get(..len)).filter(|values| near(values)).map(|values| {
            SpatialIndex::new(values.as_chunks::<SEGMENT>().0.iter().map(|n| Segment::new(point(n), point(&n[2..]))).collect())
        });
        i32::from(walls.is_some())
    })
}

/// Solta as paredes.
#[no_mangle]
pub extern "C" fn meridiano_collision_clear() {
    STATE.with_borrow_mut(|state| state.walls = None);
}

/// Entrada: `bodies` tokens e, em seguida, `steps` deslocamentos `x, y`. Devolve quantos passam, ou -1 se a entrada não serve.
#[no_mangle]
pub extern "C" fn meridiano_collision_prefix(bodies: u32, steps: u32, cell: f64, x: f64, y: f64) -> i32 {
    STATE.with_borrow(|State { input, walls }| {
        let (bodies, steps) = (bodies as usize, steps as usize);
        if bodies > MAX_LEN || steps > MAX_LEN || !near(&[cell, x, y]) {
            return -1;
        }
        let Some((walls, values)) = walls.as_ref().zip(input.get(..bodies * BODY + steps * 2)) else { return -1 };
        let (tokens, path) = values.split_at(bodies * BODY);
        let tokens = tokens.as_chunks::<BODY>().0;
        // Uma forma sem tamanho não tem espaço local.
        let solid = |n: &[f64; BODY]| n[2] * cell > 1e-9 && n[3] * cell > 1e-9;
        if !near(values) || !tokens.iter().all(solid) {
            return -1;
        }
        valid_prefix(tokens.iter().map(body), path.as_chunks::<2>().0.iter().map(|n| point(n)), Point::new(x, y), cell, walls) as i32
    })
}

/// 1 se a reta entre os dois pontos encosta numa parede, 0 se não, -1 se a entrada não serve.
#[no_mangle]
pub extern "C" fn meridiano_collision_crosses(ax: f64, ay: f64, bx: f64, by: f64) -> i32 {
    STATE.with_borrow(|State { walls, .. }| match walls {
        Some(walls) if near(&[ax, ay, bx, by]) => {
            let (from, to) = (Point::new(ax, ay), Point::new(bx, by));
            i32::from(walls.any(&Bounds::around(from, to, 0.0), |s| s.meets(from, to)))
        }
        _ => -1,
    })
}
