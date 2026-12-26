//! Screens of plugins that fdash draws from a description (ADR-0050).

mod link;
mod sessions;

pub use link::ScreenLink;
pub use sessions::{MAX_SCREEN_UPDATE_BYTES, NewScreen, PluginScreens, PluginScreensDeps};
