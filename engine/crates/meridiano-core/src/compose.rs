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

impl View {
    fn valid(&self) -> bool {
        let side = |n: f64| (1.0..=MAX_SIDE).contains(&n) && n.floor() == n;
        let scale = |n: f64| n.is_finite() && n > 0.0;
        side(self.width) && side(self.height) && scale(self.zoom) && scale(self.density) && self.x.is_finite() && self.y.is_finite()
    }
}

/// `rects` não se sobrepõem. Com `full`, há um só: o Canvas inteiro.
pub struct Plan {
    pub full: bool,
    pub dx: f64,
    pub dy: f64,
    count: usize,
    rects: [Rect; MAX_RECTS],
}

/// Pixels que o quadro andou, ou nada se não forem inteiros ou se nada do anterior continuar na tela.
fn shift(from: f64, to: f64, density: f64, side: f64) -> Option<f64> {
    let moved = (to - from) * density;
    let whole = (moved + 0.5).floor();
    ((moved - whole).abs() <= WHOLE && whole.abs() < side).then_some(whole)
}

impl Plan {
    pub fn rects(&self) -> &[Rect] {
        &self.rects[..self.count]
    }

    fn whole(view: &View) -> Self {
        let mut rects = [[0.0; 4]; MAX_RECTS];
        rects[0] = [0.0, 0.0, view.width, view.height];
        Self { full: true, dx: 0.0, dy: 0.0, count: 1, rects }
    }

    /// Acrescenta só o que ainda não está coberto. `false`: não coube.
    fn add(&mut self, rect: Rect, from: usize) -> bool {
        let [x, y, w, h] = rect;
        if w <= 0.0 || h <= 0.0 {
            return true;
        }
        let (right, bottom) = (x + w, y + h);
        for i in from..self.count {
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
        if self.count == MAX_RECTS {
            return false;
        }
        self.rects[self.count] = rect;
        self.count += 1;
        true
    }

    /// Nada: entrada inválida.
    pub fn new(before: Option<&View>, now: &View, dirty: &[Rect]) -> Option<Self> {
        let sound = |r: &Rect| r.iter().all(|n| n.is_finite()) && r[2] >= 0.0 && r[3] >= 0.0;
        if !now.valid() || before.is_some_and(|view| !view.valid()) || dirty.len() > MAX_DIRTY || !dirty.iter().all(sound) {
            return None;
        }
        Some(Self::reuse(before, now, dirty).unwrap_or_else(|| Self::whole(now)))
    }

    fn reuse(before: Option<&View>, now: &View, dirty: &[Rect]) -> Option<Self> {
        let View { width, height, .. } = *now;
        let old = before.filter(|b| b.width == width && b.height == height && b.zoom == now.zoom && b.density == now.density)?;
        let dx = shift(old.x, now.x, now.density, width)?;
        let dy = shift(old.y, now.y, now.density, height)?;
        let mut plan = Self { full: false, dx, dy, count: 0, rects: [[0.0; 4]; MAX_RECTS] };
        // As faixas que a câmera descobriu, sem repetir o canto.
        let mut fits = plan.add([if dx > 0.0 { 0.0 } else { width + dx }, 0.0, dx.abs(), height], 0);
        fits &= plan.add([dx.max(0.0), if dy > 0.0 { 0.0 } else { height + dy }, width - dx.abs(), dy.abs()], 0);
        for [x, y, w, h] in dirty {
            let (left, top) = (x.floor().max(0.0), y.floor().max(0.0));
            fits &= plan.add([left, top, (x + w).ceil().min(width) - left, (y + h).ceil().min(height) - top], 0);
        }
        let painted: f64 = plan.rects().iter().map(|r| r[2] * r[3]).sum();
        // Perto do Canvas inteiro, recortar custa mais do que refazer tudo.
        (fits && painted * 4.0 < width * height * 3.0).then_some(plan)
    }
}
