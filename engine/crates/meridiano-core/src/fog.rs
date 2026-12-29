//! Névoa: máscaras de um bit por ponto do que já foi explorado e a aparência do que é lembrado. Repete `engine/classic-fog.ts`,
//! `exploration/geometry.ts` e `exploration/mask.ts`.
//!
//! Um fragmento cobre [`SIDE`] × [`SIDE`] pontos, com o primeiro ponto no bit menos significativo. As linhas têm sempre [`SIDE`] pontos,
//! também nos fragmentos cortados pela borda do mapa: é assim que eles estão gravados.

use crate::geometry::{hypot, Point};

pub const SIDE: usize = 256;
const LINE: usize = SIDE / 8;
/// Bytes de um fragmento.
pub const TILE: usize = SIDE * LINE;
/// Vértices de um polígono.
pub const MAX_VERTICES: usize = 128;
/// Tom frio do que é lembrado.
const TONE: [u8; 3] = [14, 18, 28];

/// Passa ao fragmento os pontos vistos de um recorte com `width` pontos por linha, no máximo [`SIDE`].
pub fn discover(seen: &[u8], width: usize, tile: &mut [u8]) {
    tile.fill(0);
    for (row, line) in seen.chunks_exact(width).zip(tile.chunks_exact_mut(LINE)) {
        for (x, _) in row.iter().enumerate().filter(|(_, seen)| **seen != 0) {
            line[x >> 3] |= 1 << (x & 7);
        }
    }
}

/// Acrescenta ou tira de `tile` os pontos de `delta`. Verdadeiro se algum mudou.
pub fn merge(tile: &mut [u8], delta: &[u8], remove: bool) -> bool {
    let mut changed = 0;
    for (own, delta) in tile.iter_mut().zip(delta) {
        let next = if remove { *own & !delta } else { *own | delta };
        changed |= next ^ *own;
        *own = next;
    }
    changed != 0
}

/// RGBA com os pontos do fragmento no alfa e sem cor.
pub fn alpha(tile: &[u8], width: usize, out: &mut [u8]) {
    for (line, row) in tile.chunks_exact(LINE).zip(out.chunks_exact_mut(width * 4)) {
        for (x, pixel) in row.as_chunks_mut::<4>().0.iter_mut().enumerate() {
            *pixel = [0, 0, 0, if line[x >> 3] >> (x & 7) & 1 != 0 { 255 } else { 0 }];
        }
    }
}

/// Lembrança: o mapa sem cor, a 31% da claridade, onde o alfa de `mask` é opaco. O resto fica transparente.
pub fn darken(pixels: &mut [u8], mask: &[u8]) {
    for (pixel, mask) in pixels.as_chunks_mut::<4>().0.iter_mut().zip(mask.as_chunks::<4>().0) {
        *pixel = if mask[3] > 127 {
            let [r, g, b, _] = pixel.map(f64::from);
            // No máximo 79: a soma com o tom cabe em um byte.
            let gray = ((r * 0.3 + g * 0.59 + b * 0.11) * 0.31) as u8;
            [TONE[0] + gray, TONE[1] + gray, TONE[2] + gray, 255]
        } else {
            [0; 4]
        };
    }
}

/// Uma faixa do mapa com a altura de um fragmento: os fragmentos dela, da esquerda para a direita.
pub struct Band<'a> {
    pub tiles: &'a mut [u8],
    /// Largura do mapa em pontos.
    pub width: usize,
    /// Primeira linha do mapa na faixa e quantas ela tem, no máximo [`SIDE`].
    pub top: usize,
    pub rows: usize,
}
impl Band<'_> {
    /// Marca os pontos com o centro entre `left` e `right`.
    fn span(&mut self, row: usize, left: f64, right: f64) {
        let edge = |x: f64| ((x - 0.5).ceil().max(0.0) as usize).min(self.width);
        let end = edge(right);
        let mut x = edge(left);
        while x < end {
            let byte = &mut self.tiles[x / SIDE * TILE + row * LINE + x % SIDE / 8];
            if x % 8 == 0 && x + 8 <= end {
                *byte = 255;
                x += 8;
            } else {
                *byte |= 1 << (x % 8);
                x += 1;
            }
        }
    }
    fn line(&self, row: usize) -> f64 {
        (self.top + row) as f64 + 0.5
    }
    /// Traço de um pincel redondo, contínuo entre as amostras.
    #[inline(never)]
    pub fn brush(&mut self, points: &[Point], r: f64) {
        for (i, &b) in points.iter().enumerate() {
            let a = points[i.saturating_sub(1)];
            let (dx, dy) = (b.x - a.x, b.y - a.y);
            let len = hypot(dx, dy);
            let (low, high) = ((a.y.min(b.y) - r).floor(), a.y.max(b.y) + r);
            for row in 0..self.rows {
                let line = self.line(row);
                let y = line - 0.5;
                if y < low || y >= high {
                    continue;
                }
                let (mut left, mut right) = (f64::INFINITY, f64::NEG_INFINITY);
                let mut reach = |x: f64| {
                    left = left.min(x);
                    right = right.max(x);
                };
                for c in [a, b] {
                    let d = (r * r - (line - c.y) * (line - c.y)).sqrt();
                    // Fora do círculo não há raiz.
                    if d >= 0.0 {
                        reach(c.x - d);
                        reach(c.x + d);
                    }
                }
                if dy != 0.0 {
                    for k in [-r / len, r / len] {
                        let t = (line - a.y - dx * k) / dy;
                        if (0.0..=1.0).contains(&t) {
                            reach(a.x - dy * k + t * dx);
                        }
                    }
                }
                self.span(row, left, right);
            }
        }
    }
    /// Interior pela regra par-ímpar. No máximo [`MAX_VERTICES`] vértices.
    #[inline(never)]
    pub fn polygon(&mut self, points: &[Point]) {
        for row in 0..self.rows {
            let line = self.line(row);
            let mut crossings = [0.0; MAX_VERTICES];
            let mut count = 0;
            let mut u = points[points.len() - 1];
            for &v in points {
                if (u.y > line) != (v.y > line) {
                    let x = u.x + ((line - u.y) * (v.x - u.x)) / (v.y - u.y);
                    // Poucos por linha: inserir em ordem dispensa o ordenador da biblioteca, que pesa no binário.
                    let mut at = count;
                    while at > 0 && crossings[at - 1] > x {
                        crossings[at] = crossings[at - 1];
                        at -= 1;
                    }
                    crossings[at] = x;
                    count += 1;
                }
                u = v;
            }
            for pair in crossings[..count].as_chunks::<2>().0 {
                self.span(row, pair[0], pair[1]);
            }
        }
    }
}
