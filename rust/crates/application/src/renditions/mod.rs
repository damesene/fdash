//! Counterpart of `packages/application/src/renditions/`.

mod file_roles;
mod renderer;

pub use file_roles::RenditionProvider;
pub use renderer::{RenditionRenderer, RenditionRequest, RenditionSource};
