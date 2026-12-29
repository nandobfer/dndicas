use crate::geometry::{hypot, Point};
use crate::grid::Grid;

/// Pontos aceitos numa trajetória. O gesto para em 128; os desenhos guardados vão até 1.024.
pub const MAX_POINTS: usize = 1024;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Diagonal {
    Simple,
    /// Uma diagonal vale 1, a seguinte vale 2.
    Alternating,
    Euclidean,
}

/// Escala da medição. A grade desligada continua dando a escala, e a distância vira a reta.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Scale {
    pub grid: Grid,
    pub enabled: bool,
    /// Quanto vale uma célula, na unidade do mapa.
    pub distance: f64,
    pub diagonal: Diagonal,
}

impl Scale {
    pub fn new(grid: Grid, enabled: bool, distance: f64, diagonal: Diagonal) -> Option<Self> {
        (distance.is_finite() && distance > 0.0).then_some(Self { grid, enabled, distance, diagonal })
    }
    /// Distância de um trecho. `prior` são as diagonais já andadas nos trechos anteriores.
    pub fn distance(&self, a: Point, b: Point, prior: f64) -> f64 {
        let origin = self.grid.origin;
        // A ida e volta pela origem parece à toa, mas é a conta da referência e decide o último bit.
        let q = self.grid.to_grid(Point::new(origin.x + (a.x - b.x), origin.y + (a.y - b.y)));
        let (x, y) = (q.x.abs(), q.y.abs());
        if !self.enabled || self.diagonal == Diagonal::Euclidean {
            return self.distance * hypot(q.x, q.y);
        }
        let extra = if self.diagonal == Diagonal::Alternating {
            ((x.min(y) + prior + 1e-10) / 2.0).floor() - ((prior + 1e-10) / 2.0).floor()
        } else {
            0.0
        };
        self.distance * (x.max(y) + extra)
    }
    /// Diagonais andadas num trecho, que seguem valendo no próximo.
    fn diagonals(&self, a: Point, b: Point) -> f64 {
        if !self.enabled || self.diagonal != Diagonal::Alternating {
            return 0.0;
        }
        let (p, q) = (self.grid.to_grid(a), self.grid.to_grid(b));
        (q.x - p.x).abs().min((q.y - p.y).abs())
    }
}

#[derive(Clone, Copy, Debug, Default)]
struct Vertex {
    at: Point,
    total: f64,
    prior: f64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Reach {
    /// Só o último trecho.
    pub segment: f64,
    /// Da origem até aqui.
    pub total: f64,
}

/// Trajetória em curso. Guarda o acumulado em cada vértice: mover a ponta recalcula um trecho só, e tirar um vértice volta ao acumulado
/// anterior sem refazer o caminho.
pub struct Trail {
    vertices: [Vertex; MAX_POINTS],
    len: usize,
}

impl Default for Trail {
    fn default() -> Self {
        Self::new()
    }
}

impl Trail {
    pub const fn new() -> Self {
        Self { vertices: [Vertex { at: Point::new(0.0, 0.0), total: 0.0, prior: 0.0 }; MAX_POINTS], len: 0 }
    }
    pub fn len(&self) -> usize {
        self.len
    }
    pub fn is_empty(&self) -> bool {
        self.len == 0
    }
    pub fn clear(&mut self) {
        self.len = 0;
    }
    pub fn pop(&mut self) -> bool {
        let some = self.len > 0;
        self.len -= usize::from(some);
        some
    }
    /// Distância até `tip`, sem fixá-lo. `None` sem origem ou quando a conta não dá um número.
    pub fn reach(&self, scale: &Scale, tip: Point) -> Option<Reach> {
        let last = self.vertices[..self.len].last()?;
        let segment = scale.distance(last.at, tip, last.prior);
        let total = last.total + segment;
        total.is_finite().then_some(Reach { segment, total })
    }
    /// Fixa um vértice. O primeiro é a origem.
    pub fn push(&mut self, scale: &Scale, at: Point) -> Option<Reach> {
        if self.len == MAX_POINTS || !at.is_finite() {
            return None;
        }
        let (reach, prior) = match self.vertices[..self.len].last() {
            None => (Reach { segment: 0.0, total: 0.0 }, 0.0),
            Some(last) => (self.reach(scale, at)?, last.prior + scale.diagonals(last.at, at)),
        };
        self.vertices[self.len] = Vertex { at, total: reach.total, prior };
        self.len += 1;
        Some(reach)
    }
}
