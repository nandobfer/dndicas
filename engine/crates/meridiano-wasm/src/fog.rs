//! Névoa: a página escreve a entrada no início do espaço de trabalho, e a resposta sai nele mesmo. Nada fica guardado de uma operação para
//! a outra. As funções respondem 0 quando a entrada não serve.

use std::cell::RefCell;

use meridiano_core::fog::{alpha, darken, discover, merge, Band, MAX_VERTICES, SIDE, TILE};
use meridiano_core::Point;

/// Bytes do espaço: cabem dois recortes RGBA de um fragmento, ou uma faixa de fragmentos do maior mapa com a forma.
const MAX_LEN: usize = 1 << 19;
/// Lado do maior mapa.
const MAX_SIDE: usize = 8192;
/// Vértices e raio de um pincel.
const MAX_BRUSH: usize = 512;
const MAX_RADIUS: f64 = 256.0;
/// Bytes por vértice: `x` e `y` em `f64`, na ordem de bytes do WASM.
pub const VERTEX: usize = 16;

thread_local! {
    static ROOM: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
}
#[inline(never)]
fn with(len: usize, run: &mut dyn FnMut(&mut [u8]) -> i32) -> i32 {
    ROOM.with_borrow_mut(|room| room.get_mut(..len).map_or(0, run))
}
fn sides(width: u32, height: u32) -> Option<(usize, usize)> {
    let fits = |n: u32| (1..=SIDE as u32).contains(&n);
    (fits(width) && fits(height)).then_some((width as usize, height as usize))
}

/// Garante `len` bytes e devolve onde escrevê-los. Zero se for demais. O endereço vale até o próximo pedido maior.
#[no_mangle]
pub extern "C" fn meridiano_fog_buffer(len: u32) -> *mut u8 {
    let len = len as usize;
    if len > MAX_LEN {
        return std::ptr::null_mut();
    }
    ROOM.with_borrow_mut(|room| {
        if room.len() < len {
            *room = vec![0; len];
        }
        room.as_mut_ptr()
    })
}

/// Um byte por ponto do recorte, depois do primeiro fragmento. O fragmento descoberto sai no início.
#[no_mangle]
pub extern "C" fn meridiano_fog_discover(width: u32, height: u32) -> i32 {
    let Some((width, height)) = sides(width, height) else { return 0 };
    with(TILE + width * height, &mut |room| {
        let (tile, seen) = room.split_at_mut(TILE);
        discover(seen, width, tile);
        1
    })
}

/// Soma ao primeiro fragmento o segundo, ou tira dele com `remove`. 1 se nada mudou, 2 se mudou.
#[no_mangle]
pub extern "C" fn meridiano_fog_merge(remove: u32) -> i32 {
    with(TILE * 2, &mut |room| {
        let (tile, delta) = room.split_at_mut(TILE);
        1 + i32::from(merge(tile, delta, remove != 0))
    })
}

/// RGBA do fragmento no início, escrito depois dele.
#[no_mangle]
pub extern "C" fn meridiano_fog_alpha(width: u32, height: u32) -> i32 {
    let Some((width, height)) = sides(width, height) else { return 0 };
    with(TILE + width * height * 4, &mut |room| {
        let (tile, out) = room.split_at_mut(TILE);
        alpha(tile, width, out);
        1
    })
}

/// `points` pixels do mapa e, em seguida, a máscara deles, tudo em RGBA. A lembrança sai no lugar do mapa.
#[no_mangle]
pub extern "C" fn meridiano_fog_darken(points: u32) -> i32 {
    let len = points as usize;
    if len > SIDE * SIDE {
        return 0;
    }
    with(len * 8, &mut |room| {
        let (pixels, mask) = room.split_at_mut(len * 4);
        darken(pixels, mask);
        1
    })
}

/// Faixa de fragmentos a partir da linha `top` atingida pela forma, no início. Os `count` vértices vêm depois dela. Sem raio, é um polígono.
#[no_mangle]
pub extern "C" fn meridiano_fog_shape(count: u32, radius: f64, width: u32, height: u32, top: u32) -> i32 {
    let [count, width, height, top] = [count, width, height, top].map(|n| n as usize);
    let polygon = radius == 0.0;
    let valid = (1..=MAX_SIDE).contains(&width)
        && height <= MAX_SIDE
        && top < height
        && top % SIDE == 0
        && (0.0..=MAX_RADIUS).contains(&radius)
        && (1..=if polygon { MAX_VERTICES } else { MAX_BRUSH }).contains(&count);
    if !valid {
        return 0;
    }
    let bytes = width.div_ceil(SIDE) * TILE;
    with(bytes + count * VERTEX, &mut |room| {
        let (tiles, input) = room.split_at_mut(bytes);
        let mut points = [Point::new(0.0, 0.0); MAX_BRUSH];
        for (point, raw) in points.iter_mut().zip(input.as_chunks::<8>().0.as_chunks::<2>().0) {
            let [x, y] = raw.map(f64::from_le_bytes);
            // Compara ao contrário para que um valor que não é número também seja recusado.
            if !(x.abs() <= MAX_SIDE as f64 && y.abs() <= MAX_SIDE as f64) {
                return 0;
            }
            *point = Point::new(x, y);
        }
        tiles.fill(0);
        let mut band = Band { tiles, width, top, rows: (height - top).min(SIDE) };
        if polygon {
            band.polygon(&points[..count]);
        } else {
            band.brush(&points[..count], radius);
        }
        1
    })
}

/// Devolve o espaço de trabalho. O endereço anterior deixa de valer.
#[no_mangle]
pub extern "C" fn meridiano_fog_clear() {
    ROOM.with_borrow_mut(|room| *room = Vec::new());
}
