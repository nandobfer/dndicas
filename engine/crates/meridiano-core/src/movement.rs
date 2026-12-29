//! Tokens em movimento: posições confirmadas, o grupo que segue quem é arrastado e os arrastes alheios entre dois quadros.
//!
//! O estado recebe só o que muda. Um lote inválido não altera nada, e um lote repetido ou fora de ordem é ignorado.

use crate::geometry::{round_half_up, Point};
use crate::grid::Grid;

/// Um token na mesa. `group` zero é sem grupo.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Mover {
    pub key: u32,
    pub group: u32,
    pub position: Point,
    /// Tamanho em células.
    pub width: f64,
    pub height: f64,
}

impl Mover {
    fn valid(&self) -> bool {
        self.key != 0
            && self.position.is_finite()
            && self.width.is_finite()
            && self.height.is_finite()
            && self.width > 0.0
            && self.height > 0.0
    }
}

/// De onde um token parte no gesto, com o tamanho que ele mostra. Pode ainda não estar confirmado, e nunca altera a cena.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Origin {
    pub key: u32,
    pub position: Point,
    pub width: f64,
    pub height: f64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Applied {
    Done,
    /// Lote repetido ou mais antigo que o último aplicado.
    Stale,
    Invalid,
}

/// Trecho entre a posição na tela e a recebida.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Glide {
    pub from: Point,
    pub to: Point,
}

impl Glide {
    /// Posição depois de `elapsed`, para chegar ao fim em `span`.
    pub fn at(&self, elapsed: f64, span: f64) -> Point {
        let t = (elapsed / span).clamp(0.0, 1.0);
        if t >= 1.0 {
            return self.to;
        }
        self.from.plus(self.to.minus(self.from).times(t))
    }
}

struct Track {
    id: u32,
    at: f64,
    glides: Vec<Glide>,
}

/// Encaixe do centro de um token: lado par em cima da linha, qualquer outro no meio da célula.
pub fn land(grid: &Grid, p: Point, width: f64, height: f64) -> Point {
    let axis = |v: f64, side: f64| if side % 2.0 == 0.0 { round_half_up(v + 1e-10) } else { (v + 1e-10).floor() + 0.5 };
    let q = grid.to_grid(p);
    grid.to_world(Point::new(axis(q.x, width), axis(q.y, height)))
}

/// Acrescenta mantendo a ordem. `false` se já estava lá.
fn insert<T: Copy + Ord>(sorted: &mut Vec<T>, value: T) -> bool {
    match sorted.binary_search(&value) {
        Ok(_) => false,
        Err(at) => {
            sorted.insert(at, value);
            true
        }
    }
}

fn from(mover: Mover, Origin { position, width, height, .. }: Origin) -> Mover {
    Mover { position, width, height, ..mover }
}

/// Uma cena por vez. O chamador esvazia o espaço ao trocar de andar, de perspectiva ou de acesso.
///
/// Os índices são listas ordenadas: na quantidade de tokens de uma mesa, a busca binária basta e o binário fica pequeno.
#[derive(Default)]
pub struct Space {
    /// Revisão oficial e lote dentro dela: a perspectiva pode mudar sem que a revisão mude.
    version: (f64, f64),
    /// Por chave.
    movers: Vec<Mover>,
    /// Pares de grupo e chave.
    groups: Vec<(u32, u32)>,
    /// Quem anda no gesto em curso e de onde partiu: primeiro os condutores, depois os acompanhantes por chave.
    held: Vec<Mover>,
    /// Por faixa.
    tracks: Vec<Track>,
}

impl Space {
    pub const fn new() -> Self {
        Self { version: (0.0, 0.0), movers: Vec::new(), groups: Vec::new(), held: Vec::new(), tracks: Vec::new() }
    }
    pub fn len(&self) -> usize {
        self.movers.len()
    }
    pub fn is_empty(&self) -> bool {
        self.movers.is_empty()
    }
    pub fn clear(&mut self) {
        *self = Self::new();
    }
    fn place(&self, key: u32) -> Result<usize, usize> {
        self.movers.binary_search_by(|m| m.key.cmp(&key))
    }
    fn mover(&self, key: u32) -> Option<Mover> {
        self.place(key).ok().map(|at| self.movers[at])
    }
    /// Aplica um lote inteiro ou nada. Encerra o gesto em curso: quem arrasta volta a pegar os tokens sobre as posições novas.
    pub fn apply(&mut self, version: (f64, f64), replace: bool, upserts: &[Mover], removed: &[u32]) -> Applied {
        if !version.0.is_finite() || !version.1.is_finite() {
            return Applied::Invalid;
        }
        if version <= self.version {
            return Applied::Stale;
        }
        let mut seen = Vec::with_capacity(upserts.len() + removed.len());
        let known = |key: u32| !replace && self.place(key).is_ok();
        if !upserts.iter().all(|m| m.valid() && insert(&mut seen, m.key))
            || !removed.iter().all(|&key| known(key) && insert(&mut seen, key))
        {
            return Applied::Invalid;
        }
        self.version = version;
        self.held.clear();
        if replace {
            self.movers.clear();
            self.groups.clear();
        }
        for &key in removed {
            self.remove(key);
        }
        for &mover in upserts {
            self.remove(mover.key);
            if mover.group != 0 {
                insert(&mut self.groups, (mover.group, mover.key));
            }
            if let Err(at) = self.place(mover.key) {
                self.movers.insert(at, mover);
            }
        }
        Applied::Done
    }
    fn remove(&mut self, key: u32) {
        let Ok(at) = self.place(key) else { return };
        let old = self.movers.remove(at);
        if let Ok(at) = self.groups.binary_search(&(old.group, key)) {
            self.groups.remove(at);
        }
    }
    /// Começa a mover os condutores, a partir da origem de cada um no gesto, com os demais membros dos grupos deles. Um acompanhante em
    /// `pending` parte de lá, e os outros partem da posição confirmada. `false` se algum condutor não está na cena.
    pub fn grab(&mut self, leaders: &[Origin], pending: &[Origin]) -> bool {
        self.held.clear();
        let (mut taken, mut groups, mut followers) = (Vec::new(), Vec::new(), Vec::new());
        for &origin in leaders {
            match self.mover(origin.key).map(|mover| from(mover, origin)) {
                Some(mover) if mover.valid() && insert(&mut taken, mover.key) => {
                    insert(&mut groups, mover.group);
                    self.held.push(mover);
                }
                _ => {
                    self.held.clear();
                    return false;
                }
            }
        }
        for group in groups {
            let first = self.groups.partition_point(|&(g, _)| g < group);
            for &(_, key) in self.groups[first..].iter().take_while(|&&(g, _)| g == group) {
                if taken.binary_search(&key).is_err() {
                    insert(&mut followers, key);
                }
            }
        }
        for key in followers {
            let origin = pending.iter().find(|o| o.key == key);
            let mover = self.mover(key).map(|mover| origin.map_or(mover, |&o| from(mover, o)));
            if !mover.is_some_and(|m| m.valid()) {
                self.held.clear();
                return false;
            }
            self.held.extend(mover);
        }
        true
    }
    pub fn held(&self) -> &[Mover] {
        &self.held
    }
    /// O conjunto inteiro com o mesmo deslocamento, sempre a partir da origem: o erro não se acumula entre movimentos.
    pub fn carry(&self, delta: Point) -> impl Iterator<Item = Point> + '_ {
        self.held.iter().map(move |m| m.position.plus(delta))
    }
    /// Onde o primeiro condutor para se for solto em `p`.
    pub fn land(&self, grid: &Grid, p: Point) -> Option<Point> {
        self.held.first().map(|m| land(grid, p, m.width, m.height))
    }
    /// Quadro recebido de outra pessoa. Substitui o anterior da mesma faixa.
    pub fn follow(&mut self, id: u32, at: f64, glides: Vec<Glide>) -> bool {
        if !at.is_finite() || !glides.iter().all(|g| g.from.is_finite() && g.to.is_finite()) {
            return false;
        }
        let track = Track { id, at, glides };
        match self.tracks.binary_search_by(|t| t.id.cmp(&id)) {
            Ok(at) => self.tracks[at] = track,
            Err(at) => self.tracks.insert(at, track),
        }
        true
    }
    pub fn unfollow(&mut self, id: u32) {
        self.tracks.retain(|t| t.id != id);
    }
    /// Todas as faixas no mesmo instante, em ordem: token e luz do mesmo quadro nunca se separam.
    pub fn sample(&self, now: f64, span: f64) -> impl Iterator<Item = Point> + '_ {
        self.tracks.iter().flat_map(move |track| track.glides.iter().map(move |g| g.at(now - track.at, span)))
    }
}
