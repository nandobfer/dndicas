//! Interface do Meridiano com o navegador e com o servidor: só números, sem JSON nem alocação por chamada.
//!
//! Resultado com mais de um número sai no buffer compartilhado (`meridiano_buffer`). As funções que devolvem `i32` respondem 1 quando o
//! buffer vale e 0 quando a entrada ou o resultado não serve. Mudou assinatura, posição no buffer ou significado? Suba [`ABI`] aqui e em
//! `src/features/vtt-engine/contracts.ts`.

use std::cell::RefCell;

mod collision;
mod compose;
mod fog;
mod light;
mod movement;
mod sight;
pub use collision::*;
pub use compose::*;
pub use fog::*;
pub use light::*;
pub use movement::*;
pub use sight::*;

use meridiano_core::map::{Plan, View, MAX_REGIONS};
use meridiano_core::{Diagonal, Grid, Point, Rotation, Scale, Snap, Trail, MAX_POINTS};

pub const ABI: u32 = 1;
/// Versão de cada capacidade, na ordem dos códigos: 0 é `grid`, 1 é `measurement`, 2 é `collision`, 3 é `map`, 4 é `movement`, 5 é `light`, 6 é `sight`, 7 é `fog`, 8 é `compose`. Zero quer dizer ausente.
const CAPABILITIES: [u32; 9] = [1, 1, 1, 1, 1, 1, 1, 1, 1];

/// Entrada: pares `x, y` a partir do início. Saída de `meridiano_measure_path`: total em `OUT` e um valor por trecho em seguida.
pub const OUT: usize = MAX_POINTS * 2;
const LEN: usize = OUT + MAX_POINTS;
/// Saída de `meridiano_map_plan`: nível, regiões visíveis e total; em seguida, `MAP_FIELDS` números por região.
pub const MAP_HEAD: usize = 3;
pub const MAP_FIELDS: usize = 6;
const _: () = assert!(MAP_HEAD + MAP_FIELDS * MAX_REGIONS <= LEN);

struct Setup {
    grid: Option<Grid>,
    scale: Option<Scale>,
}
struct Memory {
    buffer: [f64; LEN],
    trail: Trail,
    path: Trail,
}

// Uma cópia por thread: no navegador há uma só, e no alvo nativo cada thread tem grade, trajetória e buffer próprios.
thread_local! {
    // À parte e só com zeros: assim estas listas não ocupam espaço no arquivo baixado.
    static MEMORY: RefCell<Memory> = const { RefCell::new(Memory { buffer: [0.0; LEN], trail: Trail::new(), path: Trail::new() }) };
    static SETUP: RefCell<Setup> = const { RefCell::new(Setup { grid: None, scale: None }) };
    static PLAN: RefCell<Plan> = const { RefCell::new(Plan::new()) };
}

/// Nenhuma função exportada chama outra com o estado emprestado.
fn with<T>(run: impl FnOnce(&mut Memory, &mut Setup) -> T) -> T {
    MEMORY.with_borrow_mut(|memory| SETUP.with_borrow_mut(|setup| run(memory, setup)))
}

fn emit(memory: &mut Memory, x: f64, y: f64) -> i32 {
    memory.buffer[0] = x;
    memory.buffer[1] = y;
    i32::from(x.is_finite() && y.is_finite())
}

fn on_grid(x: f64, y: f64, run: impl FnOnce(&Grid, Point) -> Point) -> i32 {
    with(|memory, setup| {
        let Some(grid) = setup.grid else { return 0 };
        let p = run(&grid, Point::new(x, y));
        emit(memory, p.x, p.y)
    })
}

#[no_mangle]
pub extern "C" fn meridiano_abi() -> u32 {
    ABI
}

/// `maior << 16 | menor << 8 | correção`.
#[no_mangle]
pub extern "C" fn meridiano_version() -> u32 {
    let part = |text: &str| text.bytes().fold(0, |n, digit| n * 10 + u32::from(digit - b'0'));
    part(env!("CARGO_PKG_VERSION_MAJOR")) << 16 | part(env!("CARGO_PKG_VERSION_MINOR")) << 8 | part(env!("CARGO_PKG_VERSION_PATCH"))
}

#[no_mangle]
pub extern "C" fn meridiano_capability(code: u32) -> u32 {
    CAPABILITIES.get(code as usize).copied().unwrap_or(0)
}

#[no_mangle]
pub extern "C" fn meridiano_max_points() -> u32 {
    MAX_POINTS as u32
}

/// Vale para a thread que chamou, enquanto ela existir.
#[no_mangle]
pub extern "C" fn meridiano_buffer() -> *mut f64 {
    with(|memory, _| memory.buffer.as_mut_ptr())
}

#[no_mangle]
pub extern "C" fn meridiano_grid_set(x: f64, y: f64, size: f64, cos: f64, sin: f64) -> i32 {
    with(|_, setup| {
        setup.grid = Grid::new(Point::new(x, y), size, Rotation { cos, sin });
        i32::from(setup.grid.is_some())
    })
}

#[no_mangle]
pub extern "C" fn meridiano_grid_from_world(x: f64, y: f64) -> i32 {
    on_grid(x, y, |grid, p| grid.to_grid(p))
}

#[no_mangle]
pub extern "C" fn meridiano_grid_to_world(x: f64, y: f64) -> i32 {
    on_grid(x, y, |grid, p| grid.to_world(p))
}

#[no_mangle]
pub extern "C" fn meridiano_grid_cell(x: f64, y: f64) -> i32 {
    on_grid(x, y, |grid, p| grid.cell(p))
}

/// `mode`: 0 é o centro da célula, 1 é a aresta ou o cruzamento.
#[no_mangle]
pub extern "C" fn meridiano_grid_snap(x: f64, y: f64, mode: u32, zoom: f64) -> i32 {
    let mode = match mode {
        0 => Snap::Center,
        1 if zoom.is_finite() && zoom > 0.0 => Snap::Edges,
        _ => return 0,
    };
    on_grid(x, y, |grid, p| grid.snap(p, mode, zoom))
}

/// Escala da medição, separada da grade do encaixe: uma capacidade não depende da outra. Descarta a trajetória em curso.
/// `diagonal`: 0 simples, 1 alternada, 2 euclidiana.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub extern "C" fn meridiano_measure_set(x: f64, y: f64, size: f64, cos: f64, sin: f64, enabled: u32, distance: f64, diagonal: u32) -> i32 {
    let diagonal = match diagonal {
        0 => Some(Diagonal::Simple),
        1 => Some(Diagonal::Alternating),
        2 => Some(Diagonal::Euclidean),
        _ => None,
    };
    with(|memory, setup| {
        memory.trail.clear();
        setup.scale = Grid::new(Point::new(x, y), size, Rotation { cos, sin })
            .zip(diagonal)
            .and_then(|(grid, diagonal)| Scale::new(grid, enabled != 0, distance, diagonal));
        i32::from(setup.scale.is_some())
    })
}

/// Mede de uma vez os `count` pontos escritos no buffer.
#[no_mangle]
pub extern "C" fn meridiano_measure_path(count: u32) -> i32 {
    let count = count as usize;
    with(|memory, setup| {
        let Some(scale) = setup.scale else { return 0 };
        if !(2..=MAX_POINTS).contains(&count) {
            return 0;
        }
        memory.path.clear();
        for i in 0..count {
            let at = Point::new(memory.buffer[i * 2], memory.buffer[i * 2 + 1]);
            let Some(reach) = memory.path.push(&scale, at) else { return 0 };
            memory.buffer[OUT + i] = reach.segment;
            memory.buffer[OUT] = reach.total;
        }
        1
    })
}

#[no_mangle]
pub extern "C" fn meridiano_trail_clear() {
    with(|memory, _| memory.trail.clear());
}

#[no_mangle]
pub extern "C" fn meridiano_trail_pop() -> i32 {
    with(|memory, _| i32::from(memory.trail.pop()))
}

/// Fixa um vértice. Devolve no buffer o trecho e o total até ele.
#[no_mangle]
pub extern "C" fn meridiano_trail_push(x: f64, y: f64) -> i32 {
    with(|memory, setup| {
        let Some(reach) = setup.scale.and_then(|scale| memory.trail.push(&scale, Point::new(x, y))) else { return 0 };
        emit(memory, reach.segment, reach.total)
    })
}

/// Mede até a ponta, sem fixá-la.
#[no_mangle]
pub extern "C" fn meridiano_trail_reach(x: f64, y: f64) -> i32 {
    with(|memory, setup| {
        let Some(reach) = setup.scale.and_then(|scale| memory.trail.reach(&scale, Point::new(x, y))) else { return 0 };
        emit(memory, reach.segment, reach.total)
    })
}

/// Regiões do mapa para a câmera atual. `previous`: nível em uso, ou negativo se não há. Não toca em grade, escala nem trajetória.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub extern "C" fn meridiano_map_plan(
    width: f64,
    height: f64,
    x: f64,
    y: f64,
    zoom: f64,
    view_width: f64,
    view_height: f64,
    density: f64,
    previous: i32,
) -> i32 {
    let view = View { width, height, x, y, zoom, view_width, view_height, density };
    PLAN.with_borrow_mut(|plan| {
        if !plan.update(&view, u32::try_from(previous).ok()) {
            return 0;
        }
        with(|memory, _| {
            let regions = plan.regions();
            memory.buffer[0] = f64::from(plan.level);
            memory.buffer[1] = plan.visible as f64;
            memory.buffer[2] = regions.len() as f64;
            for (out, r) in memory.buffer[MAP_HEAD..].chunks_exact_mut(MAP_FIELDS).zip(regions) {
                out.copy_from_slice(&[r.col, r.row, r.x, r.y, r.width, r.height]);
            }
        });
        1
    })
}
