//! Counterpart of `packages/contracts/src/plugins/command-categories.ts`, for the warnings: titles
//! and submenus are the web client's.

use std::collections::{HashMap, HashSet};
use std::fmt;

use crate::generated::WELL_KNOWN_COMMAND_CATEGORIES;

/// A plugin as far as its command categories go.
#[derive(Debug, Clone)]
pub struct CategorySource<'a> {
    pub plugin_id: &'a str,
    pub declared: Vec<&'a str>,
    /// The categories its commands name; repeats are fine.
    pub used: Vec<&'a str>,
}

/// Something about the categories that the log should say; the text is the log line.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CategoryWarning<'a> {
    /// `winner`, earlier by plugin id, declared the category first.
    Clash {
        category_id: &'a str,
        plugin_id: &'a str,
        winner: &'a str,
    },
    /// Commands name a category that nobody declares.
    Undeclared {
        category_id: &'a str,
        plugin_ids: Vec<&'a str>,
    },
}

impl fmt::Display for CategoryWarning<'_> {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Clash {
                category_id,
                plugin_id,
                winner,
            } => write!(
                formatter,
                "Plugin '{plugin_id}' declares command category '{category_id}', which plugin '{winner}' declared first; its declaration is ignored"
            ),
            Self::Undeclared {
                category_id,
                plugin_ids,
            } => write!(
                formatter,
                "Command category '{category_id}' is not declared; its title is made from the id (plugins {})",
                plugin_ids.join(", ")
            ),
        }
    }
}

/// What to warn about in the categories of the plugins, which come in any order. A well-known
/// category is fdash's own, whoever declares it.
pub fn command_category_warnings<'a>(plugins: &[CategorySource<'a>]) -> Vec<CategoryWarning<'a>> {
    let mut plugins: Vec<&CategorySource<'a>> = plugins.iter().collect();
    plugins.sort_by_key(|plugin| plugin.plugin_id);
    let is_own = |id: &&'a str| !WELL_KNOWN_COMMAND_CATEGORIES.contains(id);

    let mut declared: HashMap<&str, &str> = HashMap::new();
    let mut warnings = Vec::new();
    for plugin in &plugins {
        for category_id in plugin.declared.iter().copied().filter(is_own) {
            let winner = *declared.entry(category_id).or_insert(plugin.plugin_id);
            if winner != plugin.plugin_id {
                warnings.push(CategoryWarning::Clash {
                    category_id,
                    plugin_id: plugin.plugin_id,
                    winner,
                });
            }
        }
    }

    let mut undeclared: Vec<(&str, Vec<&str>)> = Vec::new();
    for plugin in &plugins {
        let mut seen = HashSet::new();
        let used = plugin.used.iter().copied().filter(|id| seen.insert(*id));
        for category_id in used.filter(is_own).filter(|id| !declared.contains_key(id)) {
            match undeclared.iter_mut().find(|(id, _)| *id == category_id) {
                Some((_, plugin_ids)) => plugin_ids.push(plugin.plugin_id),
                None => undeclared.push((category_id, vec![plugin.plugin_id])),
            }
        }
    }
    warnings.extend(undeclared.into_iter().map(|(category_id, plugin_ids)| {
        CategoryWarning::Undeclared {
            category_id,
            plugin_ids,
        }
    }));
    warnings
}
