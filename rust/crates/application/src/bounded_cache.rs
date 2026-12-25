//! No counterpart: the `Map` of `file-hints.ts` and `plugin-columns.ts` that forgets its oldest entries.

use std::collections::{HashMap, VecDeque};
use std::fmt;
use std::hash::Hash;
use std::sync::{Mutex, MutexGuard, PoisonError};

/// Values kept by key, at most `limit`; the oldest go first.
pub(crate) struct BoundedCache<K, V> {
    limit: usize,
    kept: Mutex<Kept<K, V>>,
}

struct Kept<K, V> {
    values: HashMap<K, V>,
    /// Every key of `values` once, oldest first.
    order: VecDeque<K>,
}

impl<K: Clone + Eq + Hash, V: Clone> BoundedCache<K, V> {
    pub(crate) fn new(limit: usize) -> Self {
        let kept = Mutex::new(Kept {
            values: HashMap::new(),
            order: VecDeque::new(),
        });
        Self { limit, kept }
    }

    pub(crate) fn get(&self, key: &K) -> Option<V> {
        self.kept().values.get(key).cloned()
    }

    pub(crate) fn insert(&self, key: K, value: V) {
        let mut kept = self.kept();
        if kept.values.insert(key.clone(), value).is_some() {
            return;
        }
        kept.order.push_back(key);
        if kept.order.len() > self.limit
            && let Some(oldest) = kept.order.pop_front()
        {
            kept.values.remove(&oldest);
        }
    }

    fn kept(&self) -> MutexGuard<'_, Kept<K, V>> {
        self.kept.lock().unwrap_or_else(PoisonError::into_inner)
    }
}

impl<K, V> fmt::Debug for BoundedCache<K, V> {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        let mut cache = formatter.debug_struct("BoundedCache");
        cache.field("limit", &self.limit).finish_non_exhaustive()
    }
}

#[cfg(test)]
mod tests {
    use super::BoundedCache;

    #[test]
    fn forgets_the_oldest_key_past_the_limit() {
        let cache = BoundedCache::new(2);
        for (key, value) in [("a", 1), ("b", 2), ("a", 3), ("c", 4)] {
            cache.insert(key, value);
        }
        let kept = ["a", "b", "c"].map(|key| cache.get(&key));
        assert_eq!(kept, [None, Some(2), Some(4)]);
    }
}
