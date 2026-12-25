//! No counterpart: a drive gets another disk while its job runs (ADR-0044). The drive is a link, first to a
//! folder on the disk, then to one in memory: those have two device numbers.

use std::fs;
use std::os::unix::fs::{MetadataExt as _, symlink};
use std::path::Path;
use std::sync::Arc;

use fdash_adapters::vfs::{LocalRoot, LocalRoots};
use fdash_domain::RootId;
use tempfile::TempDir;

use crate::support::{Call, HookedRoots, LocalEnv, Place as _, RunOptions, When, delete, run_on};

fn point(link: &Path, target: &Path) {
    let new = link.with_extension("new");
    symlink(target, &new).unwrap();
    fs::rename(new, link).unwrap();
}

#[test]
fn a_delete_touches_nothing_on_the_disk_that_came_while_it_ran() {
    let env = LocalEnv::new();
    let other = TempDir::new_in("/dev/shm").unwrap();
    for folder in ["a", "b"] {
        env.put("media", &format!("/{folder}/photo.jpg"), "own", 1);
        fs::create_dir(other.path().join(folder)).unwrap();
        fs::write(other.path().join(folder).join("photo.jpg"), "precious").unwrap();
    }
    let drive = env.path("", "drive");
    point(&drive, &env.path("media", ""));
    let own_disk = fs::metadata(&drive).unwrap().dev();
    assert_ne!(own_disk, fs::metadata(other.path()).unwrap().dev());

    let media = env.registry().root(&RootId::parse("media").unwrap());
    let root = LocalRoot {
        id: RootId::parse("media").unwrap(),
        os_path: drive.clone(),
        capabilities: media.unwrap().capabilities,
        disk: Some(own_disk),
    };
    let roots = LocalRoots::new([root], &env.clock(), &Arc::default());
    let others = other.path().to_owned();
    let hooked = HookedRoots::new(Arc::new(roots), move |moment| {
        if moment.call == Call::Remove && moment.when == When::After {
            point(&drive, &others);
        }
        Ok(())
    });
    let plan = vec![delete("/media/a"), delete("/media/b")];
    let run = run_on(&hooked, &*env.clock(), plan, RunOptions::default());

    assert_eq!(run.failure_reason().as_deref(), Some("otherDisk"));
    for folder in ["a", "b"] {
        let photo = other.path().join(folder).join("photo.jpg");
        assert_eq!(fs::read_to_string(photo).unwrap(), "precious");
    }
    // The job had begun on its own disk, and the rest of it is still there.
    assert!(env.path("media", "/b/photo.jpg").exists());
}
