//! Índice dos obstáculos: caixas dentro de caixas, para descartar de uma vez o que está longe.

use crate::geometry::Point;
use crate::segments::Segment;

const LEAF: usize = 12;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Bounds {
    pub min: Point,
    pub max: Point,
}

impl Bounds {
    /// Caixa que contém os dois pontos, com `margin` para todos os lados.
    pub fn around(a: Point, b: Point, margin: f64) -> Self {
        Self {
            min: Point::new(a.x.min(b.x) - margin, a.y.min(b.y) - margin),
            max: Point::new(a.x.max(b.x) + margin, a.y.max(b.y) + margin),
        }
    }
    fn of(segments: &[Segment]) -> Self {
        let none = Self { min: Point::new(f64::INFINITY, f64::INFINITY), max: Point::new(f64::NEG_INFINITY, f64::NEG_INFINITY) };
        segments.iter().fold(none, |all, s| {
            let own = Self::around(s.a, s.b, 0.0);
            Self {
                min: Point::new(all.min.x.min(own.min.x), all.min.y.min(own.min.y)),
                max: Point::new(all.max.x.max(own.max.x), all.max.y.max(own.max.y)),
            }
        })
    }
    /// Encostar conta.
    fn apart(&self, other: &Self) -> bool {
        self.min.x > other.max.x || self.max.x < other.min.x || self.min.y > other.max.y || self.max.y < other.min.y
    }
}

/// Nós em pré-ordem: o primeiro filho vem logo depois do pai, e `skip` aponta para depois da subárvore inteira.
struct Node {
    bounds: Bounds,
    skip: u32,
    first: u32,
    /// Zero num nó que só agrupa outros.
    len: u32,
}

#[derive(Default)]
pub struct SpatialIndex {
    segments: Vec<Segment>,
    nodes: Vec<Node>,
}

impl SpatialIndex {
    pub fn new(mut segments: Vec<Segment>) -> Self {
        let mut nodes = Vec::new();
        if !segments.is_empty() {
            build(&mut segments, 0, &mut nodes);
        }
        Self { segments, nodes }
    }
    pub fn len(&self) -> usize {
        self.segments.len()
    }
    pub fn is_empty(&self) -> bool {
        self.segments.is_empty()
    }
    /// Se algum segmento próximo da região satisfaz `hit`. Para no primeiro.
    pub fn any(&self, region: &Bounds, mut hit: impl FnMut(&Segment) -> bool) -> bool {
        let mut at = 0;
        while let Some(node) = self.nodes.get(at) {
            if node.bounds.apart(region) {
                at = node.skip as usize;
                continue;
            }
            let first = node.first as usize;
            if self.segments[first..first + node.len as usize].iter().any(&mut hit) {
                return true;
            }
            at += 1;
        }
        false
    }
}

/// Ordenação estável por intercalação. A diferença entre dois meios é feita na mesma ordem de contas do TypeScript, que arredonda e pode
/// empatar meios diferentes. Assim ela deixa de ser uma ordem total, e a biblioteca padrão pode abortar com uma comparação dessas.
fn sort(segments: &mut [Segment], before: impl Fn(&Segment, &Segment) -> bool) {
    let mut from = segments.to_vec();
    let mut to = from.clone();
    let mut width = 1;
    while width < from.len() {
        for (pair, out) in from.chunks(width * 2).zip(to.chunks_mut(width * 2)) {
            let (left, right) = pair.split_at(width.min(pair.len()));
            let (mut l, mut r) = (0, 0);
            for slot in out {
                let second = l == left.len() || (r < right.len() && before(&right[r], &left[l]));
                *slot = if second { right[r] } else { left[l] };
                r += usize::from(second);
                l += usize::from(!second);
            }
        }
        std::mem::swap(&mut from, &mut to);
        width *= 2;
    }
    segments.copy_from_slice(&from);
}

/// Divide ao meio pelo lado mais comprido. A profundidade é o logaritmo da quantidade.
fn build(segments: &mut [Segment], first: usize, nodes: &mut Vec<Node>) {
    let bounds = Bounds::of(segments);
    let at = nodes.len();
    let leaf = segments.len() <= LEAF;
    nodes.push(Node { bounds, skip: 0, first: first as u32, len: if leaf { segments.len() as u32 } else { 0 } });
    if !leaf {
        let wide = bounds.max.x - bounds.min.x >= bounds.max.y - bounds.min.y;
        let ends = |s: &Segment| if wide { (s.a.x, s.b.x) } else { (s.a.y, s.b.y) };
        sort(segments, |x, y| {
            let ((xa, xb), (ya, yb)) = (ends(x), ends(y));
            xa + xb - ya - yb < 0.0
        });
        let half = segments.len() / 2;
        let (left, right) = segments.split_at_mut(half);
        build(left, first, nodes);
        build(right, first + half, nodes);
    }
    nodes[at].skip = nodes.len() as u32;
}
