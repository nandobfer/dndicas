//! Passagem de tokens entre obstáculos, com o percurso inteiro conferido. Repete `barriers/collision.ts`.

use crate::geometry::{hypot, Point, Rotation};
use crate::segments::{Segment, EPSILON};
use crate::spatial::{Bounds, SpatialIndex};

/// Um token: elipse ou retângulo, medido em células.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Body {
    pub position: Point,
    pub width: f64,
    pub height: f64,
    /// Rotação **contrária** à do token: leva o mundo para os eixos dele.
    pub unturn: Rotation,
    pub circle: bool,
}

impl Body {
    /// Raio do círculo que contém a forma em qualquer ângulo.
    fn reach(&self, cell: f64) -> f64 {
        (cell * hypot(self.width, self.height)) / 2.0
    }
    /// No espaço local, a elipse vira o círculo unitário e o retângulo vai de -1 a 1.
    fn local(&self, origin: Point, p: Point, cell: f64) -> Point {
        let q = self.unturn.apply(p.minus(origin));
        Point::new((2.0 * q.x) / (self.width * cell), (2.0 * q.y) / (self.height * cell))
    }
    fn segment(&self, origin: Point, s: &Segment, cell: f64) -> Segment {
        Segment::new(self.local(origin, s.a, cell), self.local(origin, s.b, cell))
    }
}

const ORIGIN: Point = Point::new(0.0, 0.0);

/// Eixos em que um retângulo e um segmento podem se separar.
fn axes(edge: Point) -> [Point; 3] {
    [Point::new(1.0, 0.0), Point::new(0.0, 1.0), Point::new(-edge.y, edge.x)]
}

/// A faixa do segmento e os dois discos das pontas. Quem já parte de cima da parede só pode se afastar.
fn circle_hit(s: Segment, v: Point) -> bool {
    let q = s.project(ORIGIN);
    if q.distance < 1.0 - EPSILON {
        return q.point.dot(v) > 0.0 || s.distance(v) <= q.distance;
    }
    let speed = v.dot(v);
    if [s.a, s.b].iter().any(|p| p.minus(v.times((p.dot(v) / speed).clamp(0.0, 1.0))).length() < 1.0 - EPSILON) {
        return true;
    }
    let edge = s.edge();
    let normal = Point::new(-edge.y, edge.x);
    let approach = normal.dot(v);
    approach != 0.0 && s.distance(v.times((normal.dot(s.a) / approach).clamp(0.0, 1.0))) < 1.0 - EPSILON
}

/// Separação contínua: o intervalo de tempo em que as formas se sobrepõem em todos os eixos.
fn box_hit(s: Segment, v: Point) -> bool {
    let (mut first, mut last) = (f64::NEG_INFINITY, f64::INFINITY);
    let (mut escape, mut depth) = (false, f64::INFINITY);
    for axis in axes(s.edge()) {
        let r = axis.x.abs() + axis.y.abs();
        if r == 0.0 {
            continue;
        }
        let (a, b, speed) = (axis.dot(s.a) / r, axis.dot(s.b) / r, axis.dot(v) / r);
        let (lo, hi) = (a.min(b) - 1.0 + EPSILON, a.max(b) + 1.0 - EPSILON);
        if speed == 0.0 {
            if lo >= 0.0 || hi <= 0.0 {
                return false;
            }
        } else {
            first = first.max((lo / speed).min(hi / speed));
            last = last.min((lo / speed).max(hi / speed));
        }
        if (-lo).min(hi) < depth {
            depth = (-lo).min(hi);
            escape = if hi <= -lo { speed > 0.0 } else { speed < 0.0 };
        }
    }
    if first < 0.0 && last > 0.0 {
        !escape
    } else {
        first.max(0.0) < last.min(1.0)
    }
}

/// O token bate em alguma parede ao ir de `from` a `to` em linha reta.
pub fn sweep(body: &Body, from: Point, to: Point, cell: f64, walls: &SpatialIndex) -> bool {
    let v = body.local(from, to, cell);
    if v.length() == 0.0 {
        return false;
    }
    let hit = if body.circle { circle_hit } else { box_hit };
    walls.any(&Bounds::around(from, to, body.reach(cell)), |s| hit(body.segment(from, s, cell), v))
}

/// Quantos deslocamentos seguidos todos os tokens conseguem fazer. São relativos à posição de cada um; `start` é o deslocamento já
/// conferido de onde o primeiro parte.
pub fn valid_prefix<B, P>(bodies: B, path: P, start: Point, cell: f64, walls: &SpatialIndex) -> usize
where
    B: Iterator<Item = Body> + Clone,
    P: Iterator<Item = Point>,
{
    let mut last = start;
    let mut passed = 0;
    for next in path {
        if bodies.clone().any(|body| sweep(&body, body.position.plus(last), body.position.plus(next), cell, walls)) {
            break;
        }
        last = next;
        passed += 1;
    }
    passed
}

/// O grupo faz o caminho inteiro, desde a origem.
pub fn group_passes(bodies: &[Body], path: &[Point], cell: f64, walls: &SpatialIndex) -> bool {
    valid_prefix(bodies.iter().copied(), path.iter().copied(), ORIGIN, cell, walls) == path.len()
}

/// Token parado em cima de uma parede. Encostar não conta.
pub fn rests(body: &Body, cell: f64, walls: &SpatialIndex) -> bool {
    let at = body.position;
    walls.any(&Bounds::around(at, at, body.reach(cell)), |s| {
        let s = body.segment(at, s, cell);
        if body.circle {
            return s.distance(ORIGIN) < 1.0 - EPSILON;
        }
        axes(s.edge()).iter().all(|axis| {
            let reach = axis.x.abs() + axis.y.abs();
            let (a, b) = (axis.dot(s.a), axis.dot(s.b));
            reach == 0.0 || (a.min(b) < reach * (1.0 - EPSILON) && a.max(b) > -reach * (1.0 - EPSILON))
        })
    })
}
