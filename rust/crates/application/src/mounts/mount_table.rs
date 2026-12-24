//! Counterpart of `packages/application/src/mounts/mount-table.ts`.

use std::cmp::Reverse;
use std::collections::{HashMap, HashSet};

use fdash_domain::{JobId, RootKey, VfsPath};

/// What keeps a mount open.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum MountHolder {
    /// One browser connection that shows it in a tab, reported as the full set of mounted roots it
    /// uses.
    Client(String),
    /// A job whose plan reads from it (queued, running, waiting for input).
    Job(JobId),
    /// A mount nested in it (an archive inside the archive).
    Mount(RootKey),
    /// The mount with this key is being opened and reads through it.
    Opening(RootKey),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MountEntry {
    /// The mount's root directory.
    pub root: VfsPath,
    pub holders: HashSet<MountHolder>,
    /// Set exactly when nothing holds it.
    pub idle_since: Option<i64>,
}

/// Lifetime of temporary mounts (archives opened as folders, brief 7.7). A state model without any
/// I/O: the `RootResolver` applies it and opens or disposes providers accordingly.
///
/// A mount lives while a [`MountHolder`] holds it. Without holders it becomes idle and is disposed
/// after a grace period. Mounts are memory only: after a restart they are recreated from the paths in
/// tabs and plans, because a path inside a mount names its source and provider (ADR-0004).
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct MountTable {
    entries: HashMap<RootKey, MountEntry>,
}

impl MountTable {
    pub fn get(&self, key: &RootKey) -> Option<&MountEntry> {
        self.entries.get(key)
    }

    /// The mounts in no order.
    pub fn entries(&self) -> impl Iterator<Item = &MountEntry> {
        self.entries.values()
    }

    pub fn is_empty(&self) -> bool {
        self.entries.is_empty()
    }

    /// Adds a holder to a mount and, for a nested mount, makes the mount hold its source's mount. A
    /// path in a configured root is ignored (nothing to hold). Any path inside the mount may be given.
    pub fn acquire(&mut self, path: &VfsPath, holder: MountHolder) {
        let Some(mount) = path.mount() else {
            return;
        };
        let key = path.root_key();
        if let Some(entry) = self.entries.get_mut(key) {
            entry.holders.insert(holder);
            entry.idle_since = None;
            return;
        }
        let entry = MountEntry {
            root: path.root_path(),
            holders: HashSet::from([holder]),
            idle_since: None,
        };
        self.entries.insert(key.clone(), entry);
        self.acquire(&mount.source, MountHolder::Mount(key.clone()));
    }

    /// Records a mount opened on access without a holder yet (a tab path after a restart, before the
    /// client reports its mounts): it starts idle at `now`, so it expires unless something acquires it.
    /// No change when the mount is already present.
    pub fn ensure(&mut self, root: &VfsPath, now: i64) {
        if !self.entries.contains_key(root.root_key()) {
            let opening = MountHolder::Opening(root.root_key().clone());
            self.acquire(root, opening.clone());
            self.release(&opening, now);
        }
    }

    /// Removes a holder from every mount; mounts left without holders become idle at `now`.
    pub fn release(&mut self, holder: &MountHolder, now: i64) {
        for entry in self.entries.values_mut() {
            entry.release(holder, now);
        }
    }

    /// Replaces the set of mounted roots a client uses (its open tabs).
    pub fn set_client_mounts(&mut self, client_id: &str, paths: &[VfsPath], now: i64) {
        let holder = MountHolder::Client(client_id.to_owned());
        self.release(&holder, now);
        for path in paths {
            self.acquire(path, holder.clone());
        }
    }

    /// Idle mounts whose grace period has passed, innermost first. Disposing one may make its parent
    /// idle; ask again after [`MountTable::remove`].
    pub fn expired(&self, now: i64, grace_ms: i64) -> Vec<VfsPath> {
        self.innermost_first(|entry| {
            entry
                .idle_since
                .is_some_and(|since| now - since >= grace_ms)
        })
    }

    /// Removes a mount after its provider was disposed (idle, its plugin disabled, its source gone) and
    /// releases its hold on the parent mount. Mounts nested in it are removed too, so none stays whose
    /// source mount is gone. Answers the removed root directories, innermost first.
    pub fn remove(&mut self, root: &VfsPath, now: i64) -> Vec<VfsPath> {
        let key = root.root_key();
        let removed = self.innermost_first(|entry| is_within(&entry.root, key));
        for item in &removed {
            self.entries.remove(item.root_key());
            self.release(&MountHolder::Mount(item.root_key().clone()), now);
        }
        removed
    }

    fn innermost_first(&self, chosen: impl Fn(&MountEntry) -> bool) -> Vec<VfsPath> {
        let entries = self.entries.values().filter(|entry| chosen(entry));
        let mut roots: Vec<_> = entries.map(|entry| entry.root.clone()).collect();
        roots.sort_by(|a, b| {
            let order = |root: &VfsPath| Reverse(root.mount_depth());
            let by_key = || a.root_key().as_str().cmp(b.root_key().as_str());
            order(a).cmp(&order(b)).then_with(by_key)
        });
        roots
    }
}

impl MountEntry {
    fn release(&mut self, holder: &MountHolder, now: i64) {
        if self.holders.remove(holder) && self.holders.is_empty() {
            self.idle_since = Some(now);
        }
    }
}

/// True when `root` is the mount `key` or nested in it.
fn is_within(root: &VfsPath, key: &RootKey) -> bool {
    let mut outwards = std::iter::successors(Some(root), |path| Some(&path.mount()?.source));
    outwards.any(|path| path.mount().is_some() && path.root_key() == key)
}

#[cfg(test)]
mod tests {
    use fdash_domain::{JobId, VfsPath};
    use proptest::prelude::*;

    use super::{MountHolder, MountTable};

    const OUTER: &str = "/media/a.zip//acme-zip.zip:/";
    const INNER: &str = "/media/a.zip//acme-zip.zip:/b.tar//acme-tar.tar:/";
    const OTHER: &str = "/media/c.zip//acme-zip.zip:/";
    const IN_OTHER: &str = "/media/c.zip//acme-zip.zip:/d.zip//acme-zip.zip:/";

    fn path(text: &str) -> VfsPath {
        VfsPath::parse_text(text).unwrap()
    }

    fn job(id: &str) -> MountHolder {
        MountHolder::Job(JobId::parse(id).unwrap())
    }

    fn client(id: &str, paths: &[VfsPath]) -> MountTable {
        let mut table = MountTable::default();
        table.set_client_mounts(id, paths, 0);
        table
    }

    #[test]
    fn keeps_a_mount_while_a_client_or_a_job_holds_it_and_expires_it_after_the_grace_period() {
        let outer = path(OUTER);
        let mut table = client("c1", std::slice::from_ref(&outer));
        table.acquire(&outer, job("j1"));
        table.set_client_mounts("c1", &[], 10);
        assert_eq!(table.expired(10_000, 1000), []);
        table.release(&job("j1"), 20);
        assert_eq!(table.get(outer.root_key()).unwrap().idle_since, Some(20));
        assert_eq!(table.expired(1019, 1000), []);
        assert_eq!(table.expired(1020, 1000), [outer]);
    }

    #[test]
    fn a_nested_mount_holds_its_parent_until_it_goes() {
        let (outer, inner) = (path(OUTER), path(INNER));
        let mut table = client("c1", std::slice::from_ref(&inner));
        let nested = MountHolder::Mount(inner.root_key().clone());
        assert!(
            table
                .get(outer.root_key())
                .unwrap()
                .holders
                .contains(&nested)
        );
        table.set_client_mounts("c1", &[], 5);
        assert_eq!(table.expired(100, 50), std::slice::from_ref(&inner));
        assert_eq!(table.remove(&inner, 100), [inner]);
        assert_eq!(table.get(outer.root_key()).unwrap().idle_since, Some(100));
    }

    #[test]
    fn removes_nested_mounts_with_their_parent() {
        let (outer, inner, other) = (path(OUTER), path(INNER), path(OTHER));
        let mut table = client("c1", &[inner.clone(), other.clone()]);
        assert_eq!(table.remove(&outer, 1), [inner, outer]);
        let left: Vec<_> = table.entries().map(|entry| &entry.root).collect();
        assert_eq!(left, [&other]);
    }

    #[test]
    fn ignores_configured_roots() {
        let mut table = MountTable::default();
        table.acquire(&path("/media/x"), job("j1"));
        assert!(table.is_empty());
    }

    #[derive(Debug, Clone)]
    enum Action {
        Client(&'static str, Vec<&'static str>),
        AcquireJob(&'static str, &'static str),
        ReleaseJob(&'static str),
        Sweep,
        Remove(&'static str),
    }

    fn actions() -> impl Strategy<Value = Vec<Action>> {
        let roots = [OUTER, INNER, OTHER, IN_OTHER];
        let root = || prop::sample::select(roots.to_vec());
        let job = || prop::sample::select(vec!["j1", "j2"]);
        let client = prop::sample::select(vec!["c1", "c2"]);
        let action = prop_oneof![
            (client, prop::sample::subsequence(roots.to_vec(), 0..=4))
                .prop_map(|(client, roots)| Action::Client(client, roots)),
            (job(), root()).prop_map(|(job, root)| Action::AcquireJob(job, root)),
            job().prop_map(Action::ReleaseJob),
            Just(Action::Sweep),
            root().prop_map(Action::Remove),
        ];
        prop::collection::vec(action, 0..40)
    }

    fn apply(table: &mut MountTable, action: Action, now: i64) {
        match action {
            Action::Client(client, roots) => {
                let roots: Vec<_> = roots.into_iter().map(path).collect();
                table.set_client_mounts(client, &roots, now);
            }
            Action::AcquireJob(id, root) => table.acquire(&path(root), job(id)),
            Action::ReleaseJob(id) => table.release(&job(id), now),
            Action::Sweep => {
                for root in table.expired(now, 15) {
                    let holders = table.get(root.root_key()).map(|entry| entry.holders.len());
                    assert_eq!(holders.unwrap_or(0), 0);
                    table.remove(&root, now);
                }
            }
            Action::Remove(root) => {
                table.remove(&path(root), now);
            }
        }
    }

    proptest! {
        #[test]
        fn keeps_its_invariants_under_any_sequence_of_changes(actions in actions()) {
            let mut table = MountTable::default();
            for (now, action) in (10..).step_by(10).zip(actions) {
                apply(&mut table, action, now);
                for entry in table.entries() {
                    prop_assert_eq!(entry.idle_since.is_none(), !entry.holders.is_empty());
                    let source = &entry.root.mount().unwrap().source;
                    if source.mount().is_some() {
                        let nested = MountHolder::Mount(entry.root.root_key().clone());
                        prop_assert!(table.get(source.root_key()).unwrap().holders.contains(&nested));
                    }
                    for holder in &entry.holders {
                        if let MountHolder::Mount(key) = holder {
                            prop_assert!(table.get(key).is_some());
                        }
                    }
                }
            }
        }
    }
}
