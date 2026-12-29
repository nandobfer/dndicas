//! Luz: o que cada fonte alcança, a mistura das cores e o fator que multiplica o mapa. Repete `vision/geometry.ts`,
//! `vision/light-channels.ts` e `vision/master-light.ts`.
//!
//! A sombra é resolvida em cada fonte antes da soma: a parede que tapa uma não apaga nem deixa vazar outra.

use crate::geometry::{Point, Rotation};
use crate::segments::{Segment, EPSILON};
use crate::spatial::{Bounds, SpatialIndex};

/// Números por ponto em [`Painter::channels`]: soma das cores ponderadas, soma dos pesos e maior potência.
pub const CHANNELS: usize = 5;
/// Faixa junto ao limite do raio, em fração dele, onde o piso volta mesmo sem penumbra.
const RIM: f64 = 0.1;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Lamp {
    pub origin: Point,
    pub radius: f64,
    /// Até onde a luz é plena.
    pub bright: f64,
    pub power: f64,
    pub color: [f64; 3],
    pub facing: Rotation,
    /// Cosseno de metade da abertura, ou `None` em volta toda.
    pub cone: Option<f64>,
}

/// Recorte em pixels inteiros do mapa. A cada `step` pixels sai um ponto.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Area {
    pub x: f64,
    pub y: f64,
    pub width: u32,
    pub height: u32,
    pub step: u32,
}

impl Area {
    pub fn columns(&self) -> usize {
        self.width.div_ceil(self.step) as usize
    }
    pub fn rows(&self) -> usize {
        self.height.div_ceil(self.step) as usize
    }
    /// Pixel amostrado pela posição reduzida. O último fica dentro do recorte.
    fn sample(&self, index: usize, size: u32) -> usize {
        (index * self.step as usize + (self.step >> 1) as usize).min(size as usize - 1)
    }
}

/// Claridade do mapa fora das luzes.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Tone {
    /// Peso da luz ambiente na mistura.
    pub base: f64,
    /// Claridade fora das luzes, antes da cor.
    pub level: f64,
    /// Mínimo de cada canal fora das luzes.
    pub floor: f64,
    pub color: [f64; 3],
}

/// Uma fonte com as sombras das paredes ao alcance dela já preparadas. Serve a qualquer recorte.
pub struct Field {
    lamp: Lamp,
    walls: usize,
    /// Cone de sombra de cada parede: interseção dos semiplanos dos dois raios e do lado oposto dela.
    shadows: Vec<[[f64; 3]; 3]>,
    /// Paredes na mesma linha da fonte: não têm cone, e cada ponto é conferido com um raio.
    aligned: Vec<Segment>,
}

impl Field {
    pub fn new(lamp: Lamp, walls: &SpatialIndex) -> Self {
        let Point { x, y } = lamp.origin;
        let reach = Bounds::around(lamp.origin, lamp.origin, lamp.radius);
        let mut field = Self { lamp, walls: 0, shadows: Vec::new(), aligned: Vec::new() };
        walls.any(&reach, |s| {
            let near = s.a.x.max(s.b.x) >= reach.min.x
                && s.a.x.min(s.b.x) <= reach.max.x
                && s.a.y.max(s.b.y) >= reach.min.y
                && s.a.y.min(s.b.y) <= reach.max.y;
            if near {
                field.walls += 1;
                let (u, v, q, w) = (s.a.x - x, s.a.y - y, s.b.x - x, s.b.y - y);
                let cross = u * w - v * q;
                if cross.abs() < EPSILON {
                    field.aligned.push(*s);
                } else {
                    let sign = cross.signum();
                    field.shadows.push([
                        [-v * sign, u * sign, 0.0],
                        [w * sign, -q * sign, 0.0],
                        [(w - v) * sign, (u - q) * sign, cross.abs()],
                    ]);
                }
            }
            false
        });
        field
    }
    pub fn lamp(&self) -> &Lamp {
        &self.lamp
    }
    /// Quantas paredes estão ao alcance.
    pub fn walls(&self) -> usize {
        self.walls
    }
    /// O alcance encosta no recorte.
    pub fn touches(&self, area: &Area) -> bool {
        let Lamp { origin, radius, .. } = self.lamp;
        origin.x + radius >= area.x
            && origin.y + radius >= area.y
            && origin.x - radius < area.x + f64::from(area.width)
            && origin.y - radius < area.y + f64::from(area.height)
    }
    /// Marca em `mask`, com a largura do recorte, os pontos alcançados de uma linha reduzida, já sem sombras nem o que fica fora do cone.
    /// Devolve o centro, a altura e os extremos dela. À parte de [`Field::row`] para existir uma vez só no binário.
    #[inline(never)]
    fn cover(&self, area: &Area, row: usize, mask: &mut [bool]) -> Option<Line> {
        let Lamp { origin, radius, facing, cone, .. } = self.lamp;
        let (ox, oy) = (origin.x - area.x - 0.5, origin.y - area.y - 0.5);
        let j = area.sample(row, area.height) as f64;
        if j < (oy - radius).ceil().max(0.0) || j > (oy + radius).min(f64::from(area.height) - 1.0) {
            return None;
        }
        let dy = j - oy;
        let span = (radius * radius - dy * dy).max(0.0).sqrt();
        let lo = (ox - span).ceil().max(0.0);
        let hi = (ox + span).floor().min(f64::from(area.width) - 1.0);
        if lo > hi {
            return None;
        }
        mask[lo as usize..=hi as usize].fill(true);
        for edges in &self.shadows {
            // Cada linha corta a sombra em no máximo um intervalo.
            let (mut min, mut max) = (lo, hi);
            for [a, b, c] in edges {
                let d = c - b * dy - EPSILON;
                if *a > 0.0 {
                    min = min.max((ox + d / a).ceil());
                } else if *a < 0.0 {
                    max = max.min((ox + d / a).floor());
                } else if d > 0.0 {
                    max = -1.0;
                }
                if min > max {
                    break;
                }
            }
            if min <= max {
                mask[min as usize..=max as usize].fill(false);
            }
        }
        let first = ((lo - f64::from(area.step >> 1)) / f64::from(area.step)).ceil().max(0.0) as usize;
        let line = Line { ox, dy, first, last: hi as usize };
        if cone.is_some() || !self.aligned.is_empty() {
            for (_, i, square) in line.points(area) {
                if !mask[i] {
                    continue;
                }
                let dx = i as f64 - ox;
                let r = square.sqrt();
                let outside = cone.is_some_and(|limit| dx * facing.cos + dy * facing.sin < limit * r - EPSILON);
                let towards = Point::new(dx / r, dy / r);
                mask[i] = !outside && (square == 0.0 || !self.aligned.iter().any(|s| s.ray(origin, towards) < r - EPSILON));
            }
        }
        Some(line)
    }
    /// Pontos alcançados de uma linha reduzida, com o quadrado da distância até a origem. `mask` tem a largura do recorte.
    pub fn row(&self, area: &Area, row: usize, mask: &mut [bool], mut visit: impl FnMut(usize, f64)) {
        let Some(line) = self.cover(area, row, mask) else { return };
        for (column, i, square) in line.points(area) {
            if mask[i] {
                visit(column, square);
            }
        }
    }
}

/// O que uma origem alcança de uma linha do recorte.
struct Line {
    ox: f64,
    dy: f64,
    first: usize,
    last: usize,
}
impl Line {
    /// Posição reduzida, pixel e quadrado da distância de cada ponto amostrado.
    fn points<'a>(&'a self, area: &'a Area) -> impl Iterator<Item = (usize, usize, f64)> + 'a {
        (self.first..area.columns()).map(|column| (column, area.sample(column, area.width))).take_while(|(_, i)| *i <= self.last).map(|(column, i)| {
            let dx = i as f64 - self.ox;
            (column, i, dx * dx + self.dy * self.dy)
        })
    }
}

/// Queda da luz com a distância, sem a intensidade.
pub fn falloff(r: f64, bright: f64, radius: f64) -> f64 {
    if r <= bright {
        1.0 - (0.22 * r) / bright.max(1.0)
    } else {
        0.78 - (0.71 * (r - bright)) / (radius - bright)
    }
}
/// Quanto uma luz afasta o piso de um ponto: tudo enquanto a queda passa de `limit`, nada na orla.
fn hold(near: f64, edge: f64, limit: f64) -> f64 {
    edge.min(1.0).min((near / (limit * 0.25) - 3.0).max(0.0))
}
/// `Uint8ClampedArray` do JavaScript: o empate vai para o par, e o que não é número vira zero.
fn byte(value: f64) -> u8 {
    value.round_ties_even() as u8
}

/// Espaço de trabalho, reaproveitado entre recortes.
#[derive(Default)]
pub struct Painter {
    mask: Vec<bool>,
    channels: Vec<f32>,
    held: Vec<f32>,
}

impl Painter {
    /// Soma as fontes numa linha. `note` recebe a coluna, a queda, a distância até o limite do raio e o raio, e diz se o ponto conta.
    fn mix(&mut self, fields: &[Field], area: &Area, row: usize, out: &mut [f32], mut note: impl FnMut(usize, f64, f64, f64) -> bool) {
        self.mask(area.width as usize);
        for field in fields.iter().filter(|f| f.touches(area)) {
            let Lamp { radius, bright, power, color, .. } = field.lamp;
            field.row(area, row, &mut self.mask, |column, square| {
                let r = square.sqrt();
                let near = falloff(r, bright, radius);
                if !note(column, near, radius - r, radius) {
                    return;
                }
                let w = power * near;
                let at = &mut out[column * CHANNELS..][..CHANNELS];
                // Cada soma volta à precisão simples, como no `Float32Array` da referência.
                for (sum, part) in at.iter_mut().zip([w * color[0], w * color[1], w * color[2], w]) {
                    *sum = (f64::from(*sum) + part) as f32;
                }
                at[4] = f64::from(at[4]).max(w) as f32;
            });
        }
    }
    /// Mistura das fontes em cada ponto, sem ambiente nem piso: a parte comum a quem conduz e a quem joga. Com `seen`, um número por ponto,
    /// os que valem zero ficam sem luz.
    pub fn channels(&mut self, fields: &[Field], area: &Area, seen: Option<&[u8]>, out: &mut [f32]) {
        out.fill(0.0);
        let columns = area.columns();
        for (row, line) in out.chunks_exact_mut(columns * CHANNELS).enumerate() {
            self.mix(fields, area, row, line, |column, _, _, _| seen.is_none_or(|seen| seen[row * columns + column] != 0));
        }
    }
    /// Linha de trabalho, com espaço para a largura do recorte.
    #[inline(never)]
    pub(crate) fn mask(&mut self, width: usize) -> &mut [bool] {
        self.mask.resize(width, false);
        &mut self.mask
    }
    /// Fatores RGBA que multiplicam o mapa de quem conduz. O piso vale fora das luzes e volta aos poucos na orla de cada uma.
    pub fn master(&mut self, fields: &[Field], tone: &Tone, area: &Area, out: &mut [u8]) {
        let Tone { base, level, floor, color } = *tone;
        // Parte do piso que a cor ambiente não alcança.
        let tint = color.map(|c| (floor - level * c).max(0.0));
        let (mut channels, mut held) = (std::mem::take(&mut self.channels), std::mem::take(&mut self.held));
        channels.resize(area.columns() * CHANNELS, 0.0);
        held.resize(area.columns() * 2, 0.0);
        for (row, line) in out.chunks_exact_mut(area.columns() * 4).enumerate() {
            channels.fill(0.0);
            held.fill(0.0);
            // Vale a luz que mais afasta o piso em cada ponto: combinar luzes deixaria um corte onde elas se cruzam.
            self.mix(fields, area, row, &mut channels, |column, near, left, radius| {
                let edge = left / (radius * RIM).max(1.0);
                for (own, limit) in held[column * 2..][..2].iter_mut().zip([level, floor]) {
                    *own = f64::from(*own).max(hold(near, edge, limit)) as f32;
                }
                true
            });
            for ((pixel, sum), own) in line.chunks_exact_mut(4).zip(channels.chunks_exact(CHANNELS)).zip(held.chunks_exact(2)) {
                let weight = f64::from(sum[3]) + base;
                let peak = base.max(f64::from(sum[4]));
                let v = if weight == 0.0 { 0.0 } else { peak / weight };
                let lift = (level - peak).max(0.0) * (1.0 - f64::from(own[0]));
                let rest = 1.0 - f64::from(own[1]);
                for c in 0..3 {
                    let value = (f64::from(sum[c]) + color[c] * base) * v + color[c] * lift;
                    pixel[c] = byte(255.0 * (value + tint[c].min((floor - value).max(0.0)) * rest));
                }
                pixel[3] = 255;
            }
        }
        (self.channels, self.held) = (channels, held);
    }
}
