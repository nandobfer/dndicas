//! O que dá para aproveitar do quadro anterior de um Canvas: quanto ele andou e quais retângulos precisam ser refeitos. Só geometria, em
//! pixels do Canvas: imagens, camadas e pintura ficam no navegador. A referência é `campaigns/engine/classic-compose.ts`.

/// Retângulo `x, y, largura, altura`.
pub type Rect = [f64; 4];

/// Regiões alteradas por plano, e o maior número de retângulos que sai dele.
pub const MAX_DIRTY: usize = 128;
pub const MAX_RECTS: usize = 64;
const MAX_SIDE: f64 = 32_768.0;
/// Distância de um pixel inteiro ainda aceita como inteira: é só o erro da soma da câmera.
const WHOLE: f64 = 1e-6;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct View {
    /// Pixels do Canvas.
    pub width: f64,
    pub height: f64,
    /// Origem do mapa, em pixels de CSS.
    pub x: f64,
    pub y: f64,
    pub zoom: f64,
    /// Pixels do Canvas por pixel de CSS.
    pub density: f64,
}

// O binário tem teto de tamanho, e este módulo é escrito para caber nele: `inline(never)` onde há dois chamadores, um só `Plan` montado,
// a área somada ao acrescentar e um `Vec` (um vetor fixo de `MAX_RECTS` é zerado número por número).
impl View {
    #[inline(never)]
    fn valid(&self) -> bool {
        let side = |n: f64| (1.0..=MAX_SIDE).contains(&n) && n as u32 as f64 == n;
        // Um infinito ou um `NaN` em qualquer parcela deixa a soma não finita.
        let finite = (self.x + self.y + self.zoom + self.density).is_finite();
        side(self.width) && side(self.height) && self.zoom > 0.0 && self.density > 0.0 && finite
    }
}

/// `rects` não se sobrepõem. Com `full`, há um só: o Canvas inteiro.
pub struct Plan {
    pub full: bool,
    pub dx: f64,
    pub dy: f64,
    rects: Vec<Rect>,
    area: f64,
}

/// Pixels que o quadro andou, ou nada se não forem inteiros ou se nada do anterior continuar na tela.
fn shift(from: f64, to: f64, density: f64, side: f64) -> Option<f64> {
    let moved = (to - from) * density;
    let whole = (moved + 0.5).floor();
    ((moved - whole).abs() <= WHOLE && whole.abs() < side).then_some(whole)
}

impl Plan {
    pub fn rects(&self) -> &[Rect] {
        &self.rects
    }

    /// Acrescenta só o que ainda não está coberto. `false`: não coube.
    fn add(&mut self, rect: Rect, from: usize) -> bool {
        let [x, y, w, h] = rect;
        if w <= 0.0 || h <= 0.0 {
            return true;
        }
        let (right, bottom) = (x + w, y + h);
        for i in from..self.rects.len() {
            let [a, b, c, d] = self.rects[i];
            let (c, d) = (a + c, b + d);
            if a >= right || b >= bottom || c <= x || d <= y {
                continue;
            }
            let (top, low) = (y.max(b), bottom.min(d));
            return self.add([x, y, w, b - y], i + 1)
                && self.add([x, d, w, bottom - d], i + 1)
                && self.add([x, top, a - x, low - top], i + 1)
                && self.add([c, top, right - c, low - top], i + 1);
        }
        if self.rects.len() == MAX_RECTS {
            return false;
        }
        self.rects.push(rect);
        self.area += w * h;
        true
    }

    /// Nada: entrada inválida.
    pub fn new(before: Option<&View>, now: &View, dirty: &[Rect]) -> Option<Self> {
        if !now.valid() || before.is_some_and(|view| !view.valid()) || dirty.len() > MAX_DIRTY {
            return None;
        }
        if !dirty.as_flattened().iter().all(|n| n.is_finite()) || dirty.iter().any(|r| r[2] < 0.0 || r[3] < 0.0) {
            return None;
        }
        let mut plan = Self { full: false, dx: 0.0, dy: 0.0, rects: Vec::new(), area: 0.0 };
        if before.and_then(|before| plan.reuse(before, now, dirty)).is_none() {
            (plan.full, plan.dx, plan.dy) = (true, 0.0, 0.0);
            plan.rects.clear();
            plan.add([0.0, 0.0, now.width, now.height], 0);
        }
        Some(plan)
    }

    /// Nada: o quadro anterior não serve, e o que já foi acrescentado é descartado por quem chamou.
    fn reuse(&mut self, old: &View, now: &View, dirty: &[Rect]) -> Option<()> {
        let View { width, height, .. } = *now;
        if old.width != width || old.height != height || old.zoom != now.zoom || old.density != now.density {
            return None;
        }
        let dx = shift(old.x, now.x, now.density, width)?;
        let dy = shift(old.y, now.y, now.density, height)?;
        (self.dx, self.dy) = (dx, dy);
        // As faixas que a câmera descobriu, sem repetir o canto.
        let mut fits = self.add([if dx > 0.0 { 0.0 } else { width + dx }, 0.0, dx.abs(), height], 0);
        fits &= self.add([dx.max(0.0), if dy > 0.0 { 0.0 } else { height + dy }, width - dx.abs(), dy.abs()], 0);
        for [x, y, w, h] in dirty {
            let (left, top) = (x.floor().max(0.0), y.floor().max(0.0));
            fits &= self.add([left, top, (x + w).ceil().min(width) - left, (y + h).ceil().min(height) - top], 0);
        }
        // Perto do Canvas inteiro, recortar custa mais do que refazer tudo.
        (fits && self.area * 4.0 < width * height * 3.0).then_some(())
    }
}
