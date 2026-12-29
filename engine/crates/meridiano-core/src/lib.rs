//! Núcleo do Meridiano: matemática da mesa em `f64`, sem navegador, D&D, texto, permissão ou desenho.
//!
//! Cada conta repete a ordem das operações da implementação TypeScript em `src/features/campaigns`, que é a referência. Reordenar uma
//! soma muda o último bit do resultado e, em cima de uma linha da grade, a célula escolhida.

pub mod collision;
pub mod compose;
pub mod fog;
pub mod geometry;
pub mod grid;
pub mod light;
pub mod map;
pub mod measurement;
pub mod movement;
pub mod segments;
pub mod sight;
pub mod spatial;

pub use collision::{group_passes, rests, sweep, valid_prefix, Body};
pub use geometry::{hypot, round_half_up, Point, Rotation};
pub use grid::{Grid, Snap};
pub use measurement::{Diagonal, Scale, Trail, MAX_POINTS};
pub use movement::{Applied, Glide, Mover, Origin, Space};
pub use segments::Segment;
pub use spatial::{Bounds, SpatialIndex};
