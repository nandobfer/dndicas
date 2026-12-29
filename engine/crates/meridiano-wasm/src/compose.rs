use meridiano_core::compose::{Plan, Rect, View, MAX_DIRTY, MAX_RECTS};

use crate::{with, LEN};

/// Entrada: a vista atual e a anterior, com seis números cada (largura, altura, x, y, zoom, densidade), e quatro por região alterada.
pub const COMPOSE_VIEW: usize = 6;
pub const COMPOSE_DIRTY: usize = COMPOSE_VIEW * 2;
/// Saída: completo, deslocamento em x e y e quantidade; em seguida, quatro números por retângulo.
pub const COMPOSE_HEAD: usize = 4;
const _: () = assert!(COMPOSE_DIRTY + 4 * MAX_DIRTY <= LEN && COMPOSE_HEAD + 4 * MAX_RECTS <= LEN);

/// O que aproveitar do quadro anterior. Largura anterior zero: não há quadro válido.
#[no_mangle]
pub extern "C" fn meridiano_compose_plan(count: u32) -> i32 {
    let count = count as usize;
    if count > MAX_DIRTY {
        return 0;
    }
    with(|memory, _| {
        let view = |at: usize| {
            let v = &memory.buffer[at..at + COMPOSE_VIEW];
            View { width: v[0], height: v[1], x: v[2], y: v[3], zoom: v[4], density: v[5] }
        };
        let before = view(COMPOSE_VIEW);
        let mut dirty: [Rect; MAX_DIRTY] = [[0.0; 4]; MAX_DIRTY];
        for (rect, from) in dirty[..count].iter_mut().zip(memory.buffer[COMPOSE_DIRTY..].chunks_exact(4)) {
            rect.copy_from_slice(from);
        }
        let Some(plan) = Plan::new((before.width != 0.0).then_some(&before), &view(0), &dirty[..count]) else { return 0 };
        let rects = plan.rects();
        memory.buffer[..COMPOSE_HEAD].copy_from_slice(&[f64::from(u8::from(plan.full)), plan.dx, plan.dy, rects.len() as f64]);
        for (out, rect) in memory.buffer[COMPOSE_HEAD..].chunks_exact_mut(4).zip(rects) {
            out.copy_from_slice(rect);
        }
        1
    })
}
