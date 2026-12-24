//! Counterpart of `packages/adapters-node/src/vfs/item-identity.ts`.

use fdash_os::fs::Stats;

/// `Entry::identity` of a local item. Absent where the filesystem reports no inode, so nothing is ever
/// compared by a made-up one.
pub(super) fn identity_of(stats: &Stats) -> Option<String> {
    (stats.inode != 0).then(|| format!("local:{}:{}", stats.device, stats.inode))
}

/// `Entry::born` and `Entry::born_uncertain` of a local item: its creation time in nanoseconds. A
/// filesystem that keeps none may say 0 or the time of the last change instead, and a rename moves
/// that one; so a value equal to it is uncertain, also for an item written at once, whose creation time
/// is real.
pub(super) fn born_of(stats: &Stats) -> (Option<String>, bool) {
    let created = stats.created.filter(|created| created.nanos() > 0);
    let born = created.map(|created| created.nanos().to_string());
    (born, created == Some(stats.changed))
}

#[cfg(test)]
mod tests {
    use fdash_os::fs::{FileTime, ItemKind, Stats};

    use super::{born_of, identity_of};

    fn stats(inode: u64, created: Option<i128>) -> Stats {
        Stats {
            kind: ItemKind::File,
            size: 0,
            modified: FileTime::from_ms(0),
            changed: FileTime::from_nanos(1_000),
            created: created.map(FileTime::from_nanos),
            mode: 0,
            links: 1,
            device: 7,
            inode,
        }
    }

    #[test]
    fn an_identity_needs_an_inode() {
        assert_eq!(identity_of(&stats(0, None)), None);
        let large = identity_of(&stats(u64::MAX, None));
        assert_eq!(large.as_deref(), Some("local:7:18446744073709551615"));
    }

    #[test]
    fn a_creation_time_is_uncertain_when_it_may_be_the_change_time_in_its_place() {
        let born = |created| born_of(&stats(1, created));
        assert_eq!(born(None), (None, false));
        assert_eq!(born(Some(0)), (None, false));
        assert_eq!(born(Some(-5)), (None, false));
        assert_eq!(born(Some(1_000)), (Some("1000".to_owned()), true));
        assert_eq!(born(Some(999)), (Some("999".to_owned()), false));
    }
}
