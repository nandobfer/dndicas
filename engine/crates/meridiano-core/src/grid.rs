use crate::geometry::{hypot, round_half_up, Point, Rotation};

/// Grade quadrada no mundo: origem deslocada, lado e rotação.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Grid {
    pub origin: Point,
    pub size: f64,
    pub rotation: Rotation,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Snap {
    Center,
    /// Aresta mais próxima. Perto de um cruzamento, o cruzamento.
    Edges,
}

/// Alcance do cruzamento: 8 pixels de tela, sem passar de um quarto da célula.
const CROSS_PIXELS: f64 = 8.0;
const CROSS_CELL: f64 = 0.25;

impl Grid {
    /// `None` para medidas que não formam uma grade.
    pub fn new(origin: Point, size: f64, rotation: Rotation) -> Option<Self> {
        (origin.is_finite() && size.is_finite() && size > 0.0 && rotation.is_finite()).then_some(Self { origin, size, rotation })
    }
    pub fn to_world(&self, p: Point) -> Point {
        let turned = self.rotation.apply(p);
        Point::new(self.origin.x + turned.x * self.size, self.origin.y + turned.y * self.size)
    }
    pub fn to_grid(&self, p: Point) -> Point {
        let q = self.rotation.undo(Point::new(p.x - self.origin.x, p.y - self.origin.y));
        Point::new(q.x / self.size, q.y / self.size)
    }
    pub fn cell(&self, p: Point) -> Point {
        let q = self.to_grid(p);
        Point::new(cell(q.x), cell(q.y))
    }
    /// `zoom` só entra na tolerância do cruzamento, que é medida na tela.
    pub fn snap(&self, p: Point, mode: Snap, zoom: f64) -> Point {
        match mode {
            Snap::Center => {
                let c = self.cell(p);
                self.to_world(Point::new(c.x + 0.5, c.y + 0.5))
            }
            Snap::Edges => {
                let q = self.to_grid(p);
                let (x, y) = (round_half_up(q.x), round_half_up(q.y));
                let (dx, dy) = ((q.x - x).abs(), (q.y - y).abs());
                let cross = hypot(dx, dy) <= CROSS_CELL.min(CROSS_PIXELS / (zoom * self.size));
                self.to_world(Point::new(if cross || dx <= dy { x } else { q.x }, if cross || dy < dx { y } else { q.y }))
            }
        }
    }
}

/// Em cima da linha, o erro da rotação não pode jogar o ponto para a célula vizinha.
fn cell(n: f64) -> f64 {
    let near = round_half_up(n);
    if (n - near).abs() < f64::EPSILON * 16.0 * n.abs().max(1.0) {
        near
    } else {
        n.floor()
    }
}
