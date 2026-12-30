//! Regiões e níveis de resolução de um mapa grande. Só números: pixels, arquivo e desenho ficam no navegador.

/// Lado de um bloco, em pixels guardados.
pub const BLOCK: f64 = 512.0;
pub const MAX_REGIONS: usize = 256;
/// Maior lado aceito. Bem acima do limite de envio: só barra entrada sem sentido.
const MAX_SIDE: f64 = 1_048_576.0;
/// Folga para trocar o nível em uso por um mais grosso. Vale só para manter detalhe a mais, nunca a menos.
const HOLD: f64 = 1.25;

#[derive(Clone, Copy, Debug)]
pub struct View {
    pub width: f64,
    pub height: f64,
    /// Câmera: posição da origem do mapa na tela, em pixels de CSS, e zoom.
    pub x: f64,
    pub y: f64,
    pub zoom: f64,
    pub view_width: f64,
    pub view_height: f64,
    /// Pixels do Canvas por pixel de CSS.
    pub density: f64,
}

impl View {
    fn valid(&self) -> bool {
        let sizes = [self.width, self.height, self.zoom, self.view_width, self.view_height, self.density];
        sizes.iter().all(|n| n.is_finite() && *n > 0.0) && self.width.max(self.height) <= MAX_SIDE && self.x.is_finite() && self.y.is_finite()
    }
}

/// Recorte em pixels do mapa. As bordas parciais têm o tamanho exato que sobra.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Region {
    pub col: f64,
    pub row: f64,
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    distance: f64,
}

const EMPTY: Region = Region { col: 0.0, row: 0.0, x: 0.0, y: 0.0, width: 0.0, height: 0.0, distance: 0.0 };

/// Plano sem alocação. As `visible` primeiras regiões estão na tela, do centro para fora; as demais são a volta delas.
pub struct Plan {
    pub level: u32,
    pub visible: usize,
    count: usize,
    regions: [Region; MAX_REGIONS],
}

/// Blocos que tocam o trecho visível de um eixo, ou nada se o mapa está fora da tela.
fn span(from: f64, to: f64, length: f64, size: f64) -> Option<(f64, f64)> {
    let start = if from > 0.0 { from } else { 0.0 };
    let end = if to < length { to } else { length };
    (start < end).then(|| ((start / size).floor(), (end / size).ceil() - 1.0))
}

/// Do centro para fora. Ordenação por inserção: a da biblioteca padrão soma quase 10 KB ao binário, e a lista tem no máximo
/// [`MAX_REGIONS`] itens, sem chaves repetidas.
fn nearest(list: &mut [Region]) {
    let before = |a: &Region, b: &Region| a.distance.total_cmp(&b.distance).then(a.row.total_cmp(&b.row)).then(a.col.total_cmp(&b.col)).is_lt();
    for next in 1..list.len() {
        let mut at = next;
        while at > 0 && before(&list[at], &list[at - 1]) {
            list.swap(at, at - 1);
            at -= 1;
        }
    }
}

impl Plan {
    pub const fn new() -> Self {
        Self { level: 0, visible: 0, count: 0, regions: [EMPTY; MAX_REGIONS] }
    }

    pub fn regions(&self) -> &[Region] {
        &self.regions[..self.count]
    }

    /// Refaz o plano. Devolve `false`, sem regiões, quando a entrada não serve. `previous`: nível em uso.
    pub fn update(&mut self, view: &View, previous: Option<u32>) -> bool {
        self.level = 0;
        self.visible = 0;
        self.count = 0;
        if !view.valid() {
            return false;
        }
        let side = view.width.max(view.height);
        let scale = view.zoom * view.density;
        let mut top = 0;
        let mut size = BLOCK;
        while size < side {
            size *= 2.0;
            top += 1;
        }
        let (mut level, mut step) = (0, 1.0);
        while level < top && 0.5 / step >= scale {
            level += 1;
            step *= 2.0;
        }
        if level > 0 && previous == Some(level - 1) && 1.0 / step < scale * HOLD {
            level -= 1;
            step /= 2.0;
        }
        let left = (0.0 - view.x) / view.zoom;
        let right = (view.view_width - view.x) / view.zoom;
        let above = (0.0 - view.y) / view.zoom;
        let below = (view.view_height - view.y) / view.zoom;
        let (size, cols, rows) = loop {
            let size = BLOCK * step;
            let (Some(cols), Some(rows)) = (span(left, right, view.width, size), span(above, below, view.height, size)) else {
                self.level = level;
                return true;
            };
            if level >= top || (cols.1 - cols.0 + 1.0) * (rows.1 - rows.0 + 1.0) <= MAX_REGIONS as f64 {
                break (size, cols, rows);
            }
            level += 1;
            step *= 2.0;
        };
        self.level = level;
        let center = ((view.view_width / 2.0 - view.x) / view.zoom, (view.view_height / 2.0 - view.y) / view.zoom);
        let at = |col: f64, row: f64| {
            let (x, y) = (col * size, row * size);
            let (width, height) = (size.min(view.width - x), size.min(view.height - y));
            let (dx, dy) = (x + width / 2.0 - center.0, y + height / 2.0 - center.1);
            Region { col, row, x, y, width, height, distance: dx * dx + dy * dy }
        };
        let mut row = rows.0;
        while row <= rows.1 {
            let mut col = cols.0;
            while col <= cols.1 {
                self.push(at(col, row));
                col += 1.0;
            }
            row += 1.0;
        }
        self.visible = self.count;
        nearest(&mut self.regions[..self.visible]);
        if level == 0 {
            return true;
        }
        let last = ((view.width / size).ceil() - 1.0, (view.height / size).ceil() - 1.0);
        let mut row = (rows.0 - 1.0).max(0.0);
        while row <= last.1.min(rows.1 + 1.0) {
            let mut col = (cols.0 - 1.0).max(0.0);
            while col <= last.0.min(cols.1 + 1.0) {
                let seen = row >= rows.0 && row <= rows.1 && col >= cols.0 && col <= cols.1;
                if !seen {
                    self.push(at(col, row));
                }
                col += 1.0;
            }
            row += 1.0;
        }
        nearest(&mut self.regions[self.visible..self.count]);
        true
    }

    fn push(&mut self, region: Region) {
        if let Some(slot) = self.regions.get_mut(self.count) {
            *slot = region;
            self.count += 1;
        }
    }
}

impl Default for Plan {
    fn default() -> Self {
        Self::new()
    }
}
