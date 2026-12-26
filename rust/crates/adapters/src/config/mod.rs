//! The configuration of an instance.

mod compact_roots;
mod load_config;
mod toml_text;

pub use compact_roots::parse_compact_roots;
pub use load_config::{
    ConfigError, ConfigSource, PathRules, load_config, to_instance_config, unread_yaml,
};
