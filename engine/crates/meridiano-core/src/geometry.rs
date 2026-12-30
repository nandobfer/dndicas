#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Point {
    pub x: f64,
    pub y: f64,
}

impl Point {
    pub const fn new(x: f64, y: f64) -> Self {
        Self { x, y }
    }
    pub fn is_finite(self) -> bool {
        self.x.is_finite() && self.y.is_finite()
    }
    pub fn plus(self, other: Self) -> Self {
        Self::new(self.x + other.x, self.y + other.y)
    }
    pub fn minus(self, other: Self) -> Self {
        Self::new(self.x - other.x, self.y - other.y)
    }
    pub fn times(self, k: f64) -> Self {
        Self::new(self.x * k, self.y * k)
    }
    pub fn dot(self, other: Self) -> f64 {
        self.x * other.x + self.y * other.y
    }
    pub fn length(self) -> f64 {
        hypot(self.x, self.y)
    }
}

/// Seno e cosseno já calculados. Quem embarca o núcleo no navegador passa os do próprio JavaScript: assim o resultado é idêntico
/// ao da referência, e não apenas próximo.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Rotation {
    pub cos: f64,
    pub sin: f64,
}

impl Rotation {
    pub const NONE: Self = Self { cos: 1.0, sin: 0.0 };

    pub fn from_degrees(degrees: f64) -> Self {
        let turn = (degrees * std::f64::consts::PI) / 180.0;
        Self { cos: turn.cos(), sin: turn.sin() }
    }
    pub fn apply(self, p: Point) -> Point {
        Point::new(p.x * self.cos - p.y * self.sin, p.y * self.cos + p.x * self.sin)
    }
    pub fn undo(self, p: Point) -> Point {
        Self { cos: self.cos, sin: -self.sin }.apply(p)
    }
    pub fn is_finite(self) -> bool {
        self.cos.is_finite() && self.sin.is_finite()
    }
}

/// `Math.round` do JavaScript: o empate sobe, inclusive nos negativos. `f64::round` afasta do zero.
pub fn round_half_up(n: f64) -> f64 {
    let floor = n.floor();
    if n - floor >= 0.5 {
        floor + 1.0
    } else {
        floor
    }
}

/// `Math.hypot` como o V8 calcula: normaliza pelo maior valor e compensa a soma. O da biblioteca do sistema difere no último bit.
pub fn hypot(x: f64, y: f64) -> f64 {
    let (x, y) = (x.abs(), y.abs());
    if x.is_infinite() || y.is_infinite() {
        return f64::INFINITY;
    }
    if x.is_nan() || y.is_nan() {
        return f64::NAN;
    }
    let max = if x > y { x } else { y };
    if max == 0.0 {
        return 0.0;
    }
    let (mut sum, mut compensation) = (0.0, 0.0);
    for value in [x, y] {
        let n = value / max;
        let summand = n * n - compensation;
        let preliminary = sum + summand;
        compensation = (preliminary - sum) - summand;
        sum = preliminary;
    }
    sum.sqrt() * max
}
