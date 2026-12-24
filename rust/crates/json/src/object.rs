//! No counterpart: the keys of a JavaScript object, in the order JavaScript gives them.

use std::collections::HashMap;

use crate::text::WireText;
use crate::value::Json;

/// Values by key in JavaScript's order: keys that are array indices first, ascending, then the others as
/// they came. A key that comes twice keeps its first place and its last value. The key `__proto__` is
/// left out: zod drops it as well, so that it cannot replace an object's prototype (ADR-0040, 8).
#[derive(Debug, Clone, PartialEq)]
pub struct Record<T>(Vec<(WireText, T)>);

pub type JsonObject = Record<Json>;

/// Up to this many keys duplicates are found by comparing; more take a hash map, so an object with
/// very many keys costs linear time.
const COMPARED_KEYS: usize = 16;

impl<T> Record<T> {
    pub fn get(&self, key: &str) -> Option<&T> {
        self.0
            .iter()
            .find(|(name, _)| *name == key)
            .map(|(_, value)| value)
    }

    pub fn len(&self) -> usize {
        self.0.len()
    }

    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    pub fn iter(&self) -> std::slice::Iter<'_, (WireText, T)> {
        self.0.iter()
    }
}

impl<T> Default for Record<T> {
    fn default() -> Self {
        Self(Vec::new())
    }
}

impl<K: Into<WireText>, T> FromIterator<(K, T)> for Record<T> {
    fn from_iter<I: IntoIterator<Item = (K, T)>>(entries: I) -> Self {
        let mut entries = unique(entries.into_iter().map(|(key, value)| (key.into(), value)));
        if entries.iter().any(|(key, _)| array_index(key).is_some()) {
            entries.sort_by_key(|(key, _)| array_index(key).map_or((1, 0), |index| (0, index)));
        }
        Self(entries)
    }
}

impl<T> IntoIterator for Record<T> {
    type Item = (WireText, T);
    type IntoIter = std::vec::IntoIter<(WireText, T)>;

    fn into_iter(self) -> Self::IntoIter {
        self.0.into_iter()
    }
}

impl<'a, T> IntoIterator for &'a Record<T> {
    type Item = &'a (WireText, T);
    type IntoIter = std::slice::Iter<'a, (WireText, T)>;

    fn into_iter(self) -> Self::IntoIter {
        self.0.iter()
    }
}

fn unique<T>(entries: impl Iterator<Item = (WireText, T)>) -> Vec<(WireText, T)> {
    let mut unique: Vec<(WireText, T)> = Vec::with_capacity(entries.size_hint().0);
    let mut places: HashMap<WireText, usize> = HashMap::new();
    for (key, value) in entries.filter(|(key, _)| *key != "__proto__") {
        if unique.len() == COMPARED_KEYS {
            places = unique
                .iter()
                .enumerate()
                .map(|(place, (key, _))| (key.clone(), place))
                .collect();
        }
        let place = if unique.len() < COMPARED_KEYS {
            unique.iter().position(|(known, _)| *known == key)
        } else {
            places.get(&key).copied()
        };
        if let Some((_, known)) = place.and_then(|place| unique.get_mut(place)) {
            *known = value;
        } else {
            if unique.len() >= COMPARED_KEYS {
                places.insert(key.clone(), unique.len());
            }
            unique.push((key, value));
        }
    }
    unique
}

/// The number of a key that JavaScript treats as an array index (`"0"`, `"42"`, not `"042"`).
fn array_index(key: &WireText) -> Option<u32> {
    let text = key.as_str()?;
    let digits = !text.is_empty() && text.bytes().all(|byte| byte.is_ascii_digit());
    let canonical = digits && (text == "0" || !text.starts_with('0'));
    let index = canonical.then(|| text.parse::<u32>().ok()).flatten()?;
    (index != u32::MAX).then_some(index)
}
