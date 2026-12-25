//! Counterpart of the probes in `packages/adapters-node/src/vfs/local-root-registry.ts` and of
//! `probe-name-rules.ts`.

use std::ffi::{OsStr, OsString};
use std::io::{self, ErrorKind};
use std::path::Path;

use fdash_domain::{NameCharset, NameRules, RootCapabilities};
use fdash_os::fs::{Folder, ItemKind, Root};

use super::remove_tree::remove_tree;

/// Entries looked at to find out whether a read-only root distinguishes case.
const MAX_LOOKED_AT: usize = 1_000;

/// The capabilities of the root at `path`: what the platform usually means, corrected by what the disk
/// does. A Linux server may serve a volume that ignores case (SMB, NTFS) or one without links or POSIX
/// modes (FAT, many SMB shares), and the checks of a plan and the job runtime depend on it. A
/// writable root is probed in a folder that is removed again, a read-only one only by looking.
pub(super) fn probe_capabilities(path: &Path, writable: bool) -> RootCapabilities {
    let mut found = default_capabilities(writable);
    let probed = writable && probe_by_writing(path, &mut found).is_ok();
    if !probed && let Some(case_sensitive) = probe_case_by_looking(path) {
        found.case_sensitive = case_sensitive;
    }
    found
}

/// What roots on this platform usually can.
pub(super) fn default_capabilities(writable: bool) -> RootCapabilities {
    let is_windows = cfg!(windows);
    RootCapabilities {
        writable,
        case_sensitive: !is_windows,
        supports_symlinks: !is_windows,
        supports_posix_permissions: !is_windows,
        name_rules: Some(NameRules {
            charset: if is_windows {
                NameCharset::Windows
            } else {
                NameCharset::Posix
            },
            requires_utf8: is_windows,
            max_length: 255,
        }),
    }
}

/// Fails when the probe folder cannot be made; whatever else cannot be found out keeps its default.
fn probe_by_writing(path: &Path, found: &mut RootCapabilities) -> io::Result<()> {
    let root = Root::open(path)?.folder(&[]).map_err(|_| {
        // The root itself leads nowhere else.
        io::Error::from(ErrorKind::NotFound)
    })?;
    let id = uuid::Uuid::now_v7().as_u64_pair().1;
    let name = OsString::from(format!(".fdash-probe-{id:016x}"));
    root.make_folder(&name)?;
    if let Ok(probe) = root.folder(&name) {
        probe_folder(&probe, found);
    }
    // One that is left is empty or nearly so, and its name says whose it is.
    let _ = remove_tree(&root, &name);
    Ok(())
}

fn probe_folder(probe: &Folder, found: &mut RootCapabilities) {
    let file = OsStr::new("probe-a");
    if let Ok(created) = probe.create_file(file) {
        found.supports_posix_permissions = has_modes(&created);
    }
    if let Ok(original) = probe.stats_of(file) {
        let other = probe.stats_of(OsStr::new("PROBE-A"));
        found.case_sensitive = !other.is_ok_and(|other| other.is_same_item(&original));
    }
    let link = OsStr::new("probe-link");
    let linked = probe
        .make_link(link, file)
        .and_then(|()| probe.stats_of(link));
    found.supports_symlinks = linked.is_ok_and(|link| link.kind == ItemKind::Link);
    if let Some(rules) = &mut found.name_rules {
        if !creates(probe, OsStr::new("probe-<?")) {
            rules.charset = NameCharset::Windows;
        }
        if !takes_bytes(probe) {
            rules.requires_utf8 = true;
        }
    }
}

/// Whether a change of the mode reads back. Never on Windows, where a file has none.
fn has_modes(file: &fdash_os::fs::File) -> bool {
    [0o640, 0o604].into_iter().all(|mode| {
        let read = file.set_mode(mode).and_then(|()| file.stats());
        read.is_ok_and(|stats| stats.mode & 0o777 == mode)
    })
}

/// Whether the filesystem takes a name that is not UTF-8.
#[cfg(unix)]
fn takes_bytes(probe: &Folder) -> bool {
    use std::os::unix::ffi::OsStrExt as _;
    creates(probe, OsStr::from_bytes(b"probe-\xff"))
}

#[cfg(windows)]
fn takes_bytes(_probe: &Folder) -> bool {
    false
}

fn creates(probe: &Folder, name: &OsStr) -> bool {
    probe.create_file(name).is_ok()
}

/// Whether the filesystem of the root distinguishes case. Looks up an entry inside the root (so the
/// root's own filesystem answers, not the one it is mounted on, M1-02) under its name with the case of
/// its letters swapped: the same file means that it does not, nothing there that it does. None when no
/// entry has letters or the root cannot be read.
fn probe_case_by_looking(path: &Path) -> Option<bool> {
    let root = Root::open(path).ok()?.folder(&[]).ok()?;
    let names = root.names().ok()?;
    for name in names.iter().take(MAX_LOOKED_AT) {
        let Some(swapped) = name.to_str().and_then(swap_case).map(OsString::from) else {
            continue;
        };
        if names.contains(&swapped) {
            continue;
        }
        let original = root.stats_of(name).ok()?;
        match root.stats_of(&swapped) {
            Ok(other) => return Some(!other.is_same_item(&original)),
            Err(error) if error.kind() == ErrorKind::NotFound => return Some(true),
            Err(_) => {}
        }
    }
    None
}

/// The text with the case of its letters swapped, when that says something: only pairs of one letter
/// each do (`ß` becomes `SS`, which proves nothing).
fn swap_case(text: &str) -> Option<String> {
    let swap = |text: &str| -> String {
        let letters = text.chars().map(|letter| {
            if letter.is_lowercase() {
                letter.to_uppercase().collect::<String>()
            } else {
                letter.to_lowercase().collect()
            }
        });
        letters.collect()
    };
    let swapped = swap(text);
    let is_pair = swapped != text && swap(&swapped) == text;
    (is_pair && swapped.chars().count() == text.chars().count()).then_some(swapped)
}

#[cfg(test)]
mod tests {
    use super::swap_case;

    #[test]
    fn only_simple_pairs_of_letters_prove_something() {
        assert_eq!(swap_case("Movies 1").as_deref(), Some("mOVIES 1"));
        assert_eq!(swap_case("123"), None);
        assert_eq!(swap_case("straße"), None);
    }
}
