//! Segmentos: projeção, raio, travessia e recorte. Repete `barriers/geometry.ts` e `vision/geometry.ts`.

use crate::geometry::Point;

/// Folga das decisões geométricas da mesa.
pub const EPSILON: f64 = 1e-8;

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Segment {
    pub a: Point,
    pub b: Point,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Projection {
    /// Posição ao longo do segmento, de 0 a 1.
    pub t: f64,
    pub point: Point,
    pub distance: f64,
}

impl Segment {
    pub const fn new(a: Point, b: Point) -> Self {
        Self { a, b }
    }
    pub fn is_finite(self) -> bool {
        self.a.is_finite() && self.b.is_finite()
    }
    pub fn edge(self) -> Point {
        self.b.minus(self.a)
    }
    pub fn at(self, t: f64) -> Point {
        self.a.plus(self.edge().times(t))
    }
    pub fn project(self, p: Point) -> Projection {
        let v = self.edge();
        let square = v.dot(v);
        let t = (p.minus(self.a).dot(v) / if square == 0.0 { 1.0 } else { square }).clamp(0.0, 1.0);
        let point = self.at(t);
        Projection { t, point, distance: p.minus(point).length() }
    }
    pub fn distance(self, p: Point) -> f64 {
        self.project(p).distance
    }
    /// Distância de `origin` até o segmento na direção unitária `towards`, ou infinito. Quem corre sobre a própria linha encosta na
    /// ponta mais próxima.
    pub fn ray(self, origin: Point, towards: Point) -> f64 {
        let (p, edge) = (self.a.minus(origin), self.edge());
        let turn = towards.x * edge.y - towards.y * edge.x;
        let off = p.x * towards.y - p.y * towards.x;
        if turn.abs() < EPSILON {
            if off.abs() > EPSILON {
                return f64::INFINITY;
            }
            let from = p.x * towards.x + p.y * towards.y;
            let to = from + edge.x * towards.x + edge.y * towards.y;
            return if from.max(to) < 0.0 { f64::INFINITY } else { from.min(to).max(0.0) };
        }
        let t = (p.x * edge.y - p.y * edge.x) / turn;
        let s = off / turn;
        if t >= -EPSILON && (-EPSILON..=1.0 + EPSILON).contains(&s) {
            t.max(0.0)
        } else {
            f64::INFINITY
        }
    }
    /// A reta entre os dois pontos encosta no segmento. Encostar conta, ao contrário da passagem de um token. Sem distância, não.
    pub fn meets(self, from: Point, to: Point) -> bool {
        let way = to.minus(from);
        let distance = way.length();
        distance != 0.0 && self.ray(from, Point::new(way.x / distance, way.y / distance)) <= distance
    }
    /// O que sobra do segmento fora das aberturas, em ordem de início e dadas em frações dele.
    pub fn cut(self, openings: impl IntoIterator<Item = (f64, f64)>, mut keep: impl FnMut(Segment)) {
        let mut start = 0.0;
        for (from, to) in openings {
            if from > start {
                keep(Self::new(self.at(start), self.at(from)));
            }
            start = to;
        }
        if start < 1.0 {
            keep(Self::new(self.at(start), self.b));
        }
    }
}
