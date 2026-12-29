//! Visão: o que um conjunto de observadores alcança num recorte. Repete `sightRaster` de `vision/raster.ts`.
//!
//! O campo de cada observador é um [`Field`], com as mesmas sombras e cones da luz. Nele, `bright` é o alcance da visão no escuro, e
//! intensidade e cor não são usadas. Escurecer o que não tem luz fica para quem compõe a imagem, que conhece o ambiente da cena.

use crate::light::{Area, Field, Painter};

pub const HIDDEN: u8 = 0;
/// Alcançado, mas só aparece se houver luz.
pub const SEEN: u8 = 1;
/// Dentro da visão no escuro de algum observador: vale mais que [`SEEN`], qualquer que seja a ordem deles.
pub const DARK: u8 = 2;

impl Painter {
    /// União dos observadores, com um número por ponto.
    pub fn sight(&mut self, eyes: &[Field], area: &Area, seen: &mut [u8]) {
        seen.fill(HIDDEN);
        let mask = self.mask(area.width as usize);
        for eye in eyes.iter().filter(|eye| eye.touches(area)) {
            let dark = eye.lamp().bright;
            for (row, line) in seen.chunks_exact_mut(area.columns()).enumerate() {
                eye.row(area, row, mask, |column, square| {
                    let state = if dark != 0.0 && square <= dark * dark { DARK } else { SEEN };
                    line[column] = line[column].max(state);
                });
            }
        }
    }
}
