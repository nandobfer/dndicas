//! Movimentação: a cena entra uma vez e depois só o que mudou. Entrada e saída usam o mesmo buffer, que só cresce.

use std::cell::RefCell;

use meridiano_core::{Applied, Glide, Grid, Mover, Origin, Point, Rotation, Space};

/// Números por token: `chave, grupo, x, y, largura, altura`. Grupo zero é sem grupo.
pub const MOVER: usize = 6;
/// Números por origem no gesto: `chave, x, y, largura, altura`.
pub const ORIGIN: usize = 5;
/// Números por trecho de um arraste alheio: `x, y` de onde está e `x, y` de onde vai.
pub const GLIDE: usize = 4;
/// Teto de um pedido, contra uma contagem corrompida.
const MAX_LEN: usize = 1 << 16;

struct State {
    data: Vec<f64>,
    space: Space,
}

thread_local! {
    static STATE: RefCell<State> = const { RefCell::new(State { data: Vec::new(), space: Space::new() }) };
}

fn key(n: f64) -> Option<u32> {
    (n >= 0.0 && n <= f64::from(u32::MAX) && n.fract() == 0.0).then_some(n as u32)
}
/// Escreve pontos no começo do buffer e devolve quantos foram, ou -1 se não couberem ou algum não for finito.
fn emit(data: &mut [f64], points: impl Iterator<Item = Point>) -> i32 {
    let mut count = 0;
    for p in points {
        let Some(to) = data.get_mut(count * 2..count * 2 + 2) else { return -1 };
        if !p.is_finite() {
            return -1;
        }
        to.copy_from_slice(&[p.x, p.y]);
        count += 1;
    }
    count as i32
}

/// Garante espaço para `len` números e devolve o endereço. Zero se for demais. Vale até o próximo pedido maior.
#[no_mangle]
pub extern "C" fn meridiano_movement_buffer(len: u32) -> *mut f64 {
    let len = len as usize;
    if len > MAX_LEN {
        return std::ptr::null_mut();
    }
    STATE.with_borrow_mut(|State { data, .. }| {
        if data.len() < len {
            data.reserve_exact(len - data.len());
            data.resize(len, 0.0);
        }
        data.as_mut_ptr()
    })
}

/// Entrada: `upserts` tokens e, em seguida, `removed` chaves. 1 aplicado, 0 repetido ou antigo, -1 inválido: nesse caso nada mudou.
#[no_mangle]
pub extern "C" fn meridiano_movement_apply(revision: f64, lot: f64, replace: u32, upserts: u32, removed: u32) -> i32 {
    STATE.with_borrow_mut(|State { data, space }| {
        let (upserts, removed) = (upserts as usize, removed as usize);
        if upserts > MAX_LEN || removed > MAX_LEN {
            return -1;
        }
        let Some(values) = data.get(..upserts * MOVER + removed) else { return -1 };
        let (movers, keys) = values.split_at(upserts * MOVER);
        let movers: Option<Vec<_>> = movers
            .as_chunks::<MOVER>()
            .0
            .iter()
            .map(|n| Some(Mover { key: key(n[0])?, group: key(n[1])?, position: Point::new(n[2], n[3]), width: n[4], height: n[5] }))
            .collect();
        let keys: Option<Vec<_>> = keys.iter().map(|n| key(*n)).collect();
        let Some((movers, keys)) = movers.zip(keys) else { return -1 };
        match space.apply((revision, lot), replace != 0, &movers, &keys) {
            Applied::Done => 1,
            Applied::Stale => 0,
            Applied::Invalid => -1,
        }
    })
}

/// Entrada: `count` condutores e, em seguida, `pending` acompanhantes que ainda não estão na posição confirmada. Devolve quantos tokens andam juntos e deixa as chaves deles no buffer, ou -1.
#[no_mangle]
pub extern "C" fn meridiano_movement_grab(count: u32, pending: u32) -> i32 {
    STATE.with_borrow_mut(|State { data, space }| {
        let (count, pending) = (count as usize, pending as usize);
        if count == 0 || count > MAX_LEN || pending > MAX_LEN {
            return -1;
        }
        let Some(values) = data.get(..(count + pending) * ORIGIN) else { return -1 };
        let origins: Option<Vec<_>> = values
            .as_chunks::<ORIGIN>()
            .0
            .iter()
            .map(|n| Some(Origin { key: key(n[0])?, position: Point::new(n[1], n[2]), width: n[3], height: n[4] }))
            .collect();
        if !origins.is_some_and(|origins| space.grab(&origins[..count], &origins[count..])) || data.len() < space.held().len() {
            return -1;
        }
        for (to, mover) in data.iter_mut().zip(space.held()) {
            *to = f64::from(mover.key);
        }
        space.held().len() as i32
    })
}

/// Desloca quem está no gesto. Devolve quantas posições escreveu, na ordem de `grab`, ou -1.
#[no_mangle]
pub extern "C" fn meridiano_movement_carry(x: f64, y: f64) -> i32 {
    STATE.with_borrow_mut(|State { data, space }| emit(data, space.carry(Point::new(x, y))))
}

/// Encaixe do primeiro condutor em `x, y`, na grade recebida. 1 com o ponto no buffer, -1 se não há resposta.
#[no_mangle]
#[allow(clippy::too_many_arguments)]
pub extern "C" fn meridiano_movement_land(gx: f64, gy: f64, size: f64, cos: f64, sin: f64, x: f64, y: f64) -> i32 {
    STATE.with_borrow_mut(|State { data, space }| {
        let point = Grid::new(Point::new(gx, gy), size, Rotation { cos, sin }).and_then(|grid| space.land(&grid, Point::new(x, y)));
        point.map_or(-1, |p| emit(data, std::iter::once(p)))
    })
}

/// Entrada: `count` trechos de um quadro recebido em `at`. 1 aceito, -1 inválido.
#[no_mangle]
pub extern "C" fn meridiano_movement_follow(track: u32, at: f64, count: u32) -> i32 {
    STATE.with_borrow_mut(|State { data, space }| {
        let count = count as usize;
        if count > MAX_LEN {
            return -1;
        }
        let Some(values) = data.get(..count * GLIDE) else { return -1 };
        let glides =
            values.as_chunks::<GLIDE>().0.iter().map(|n| Glide { from: Point::new(n[0], n[1]), to: Point::new(n[2], n[3]) }).collect();
        if space.follow(track, at, glides) {
            1
        } else {
            -1
        }
    })
}

#[no_mangle]
pub extern "C" fn meridiano_movement_unfollow(track: u32) {
    STATE.with_borrow_mut(|state| state.space.unfollow(track));
}

/// Todos os arrastes alheios no instante `now`, pela ordem das faixas. Devolve quantas posições escreveu, ou -1.
#[no_mangle]
pub extern "C" fn meridiano_movement_sample(now: f64, span: f64) -> i32 {
    if !now.is_finite() || !span.is_finite() || span <= 0.0 {
        return -1;
    }
    STATE.with_borrow_mut(|State { data, space }| emit(data, space.sample(now, span)))
}

/// Solta a cena inteira.
#[no_mangle]
pub extern "C" fn meridiano_movement_clear() {
    STATE.with_borrow_mut(|state| state.space.clear());
}
