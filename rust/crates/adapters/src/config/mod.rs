//! Counterpart of `packages/adapters-node/src/config`.

mod compact_roots;
mod load_config;
mod yaml;

pub use compact_roots::parse_compact_roots;
pub use load_config::{ConfigError, ConfigSource, PathRules, load_config, to_instance_config};
