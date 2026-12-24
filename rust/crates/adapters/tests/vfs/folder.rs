//! Counterpart of `packages/adapters-node/src/test-support/temp-dir.ts`.

use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;

use fdash_adapters::system::SystemClock;
use fdash_adapters::vfs::{LocalRootRegistry, LocalVfs, LocalVfsOptions};
use fdash_application::ports::{
    BlockingVfs as _, ByteReader, BytesReader, Clock, ListOptions, ReadOptions, WriteOptions,
};
use fdash_application::testing::test_path;
use fdash_contracts::RootConfig;
use fdash_domain::{DomainError, DomainErrorCode, Entry, RootCapabilities};
use tempfile::TempDir;

/// A folder of a test, removed with it. The root `media` is `root` in it.
#[derive(Debug)]
pub(crate) struct TestFolder(TempDir);

impl TestFolder {
    /// With the folder `root/docs`, holding the file `a.txt` with the content `a`.
    pub(crate) fn new() -> Self {
        // On disk, never in the temporary folder of the system, which may be in memory (AGENTS.md).
        let folder = Self(TempDir::new_in(env!("CARGO_TARGET_TMPDIR")).unwrap());
        folder.file("root/docs/a.txt", "a");
        folder
    }

    pub(crate) fn path(&self, path: &str) -> PathBuf {
        // Piece by piece: a program of Windows takes `/` for the start of an option.
        let pieces = path.split('/');
        pieces.fold(self.0.path().to_owned(), |path, name| path.join(name))
    }

    /// Writes a file, with its folders.
    pub(crate) fn file(&self, path: &str, content: &str) {
        let file = self.path(path);
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        fs::write(file, content).unwrap();
    }

    pub(crate) fn folder(&self, path: &str) {
        fs::create_dir_all(self.path(path)).unwrap();
    }

    pub(crate) fn text(&self, path: &str) -> String {
        fs::read_to_string(self.path(path)).unwrap()
    }

    pub(crate) fn names(&self, path: &str) -> Vec<String> {
        let names = fs::read_dir(self.path(path)).unwrap();
        let mut names: Vec<_> = names
            .map(|item| item.unwrap().file_name().to_string_lossy().into_owned())
            .collect();
        names.sort();
        names
    }

    pub(crate) fn root(&self) -> LocalVfs {
        self.root_with(Arc::new(SystemClock), |_| ())
    }

    pub(crate) fn root_with(
        &self,
        clock: Arc<dyn Clock>,
        change: impl FnOnce(&mut RootCapabilities),
    ) -> LocalVfs {
        self.vfs(clock, change, None)
    }

    /// The root of a job that is for the disk with this number.
    pub(crate) fn root_for_disk(&self, expected_disk: Option<u64>) -> LocalVfs {
        self.vfs(Arc::new(SystemClock), |_| (), expected_disk)
    }

    fn vfs(
        &self,
        clock: Arc<dyn Clock>,
        change: impl FnOnce(&mut RootCapabilities),
        expected_disk: Option<u64>,
    ) -> LocalVfs {
        let mut capabilities = RootCapabilities {
            writable: true,
            case_sensitive: cfg!(unix),
            supports_symlinks: true,
            supports_posix_permissions: cfg!(unix),
            name_rules: None,
        };
        change(&mut capabilities);
        LocalVfs::new(LocalVfsOptions {
            root: test_path("/media"),
            os_path: self.path("root"),
            capabilities,
            expected_disk,
            clock,
            calls: Arc::default(),
        })
    }

    /// Roots at `(id, path, writable)`.
    pub(crate) fn registry(&self, roots: &[(&str, &str, bool)]) -> LocalRootRegistry {
        let roots = roots
            .iter()
            .map(|(id, path, writable)| self.config(id, path, *writable));
        open(&roots.collect::<Vec<_>>())
    }

    pub(crate) fn config(&self, id: &str, path: &str, writable: bool) -> RootConfig {
        RootConfig {
            id: id.to_owned(),
            path: self.path(path).to_str().unwrap().into(),
            writable,
            label: None,
            windows_names: None,
        }
    }
}

pub(crate) fn open(roots: &[RootConfig]) -> LocalRootRegistry {
    let clock: Arc<dyn Clock> = Arc::new(SystemClock);
    LocalRootRegistry::open(roots, &clock).unwrap()
}

/// Makes a link to a folder; on Windows a junction, which needs no privilege.
pub(crate) fn link_folder(target: &Path, link: &Path) {
    #[cfg(unix)]
    std::os::unix::fs::symlink(target, link).unwrap();
    #[cfg(windows)]
    {
        let made = std::process::Command::new("cmd")
            .args(["/d", "/c", "mklink", "/J"])
            .args([link, target])
            .output()
            .unwrap();
        assert!(made.status.success());
    }
}

/// The code of a failure, none for a success.
pub(crate) fn code<T>(result: Result<T, DomainError>) -> Option<DomainErrorCode> {
    result.err().map(|error| error.code)
}

pub(crate) fn data(content: &'static str) -> BytesReader {
    BytesReader::new(content)
}

pub(crate) fn overwriting(overwrite: bool) -> WriteOptions {
    WriteOptions {
        overwrite,
        ..WriteOptions::default()
    }
}

pub(crate) fn collect(mut data: Box<dyn ByteReader>) -> Result<Vec<u8>, DomainError> {
    let mut content = Vec::new();
    let mut buffer = vec![0; 100_000];
    loop {
        let length = data.read(&mut buffer)?;
        let Some(read) = buffer.get(..length).filter(|read| !read.is_empty()) else {
            return Ok(content);
        };
        content.extend_from_slice(read);
    }
}

pub(crate) fn read(vfs: &LocalVfs, path: &str) -> Result<String, DomainError> {
    let content = vfs.read(&test_path(path), ReadOptions::default())?;
    Ok(String::from_utf8(collect(content.data)?).unwrap())
}

pub(crate) fn list(vfs: &LocalVfs, path: &str) -> Vec<Entry> {
    let listed = vfs.list(&test_path(path), &ListOptions::default());
    listed.unwrap().entries
}

pub(crate) fn names_of(entries: &[Entry]) -> Vec<String> {
    let names = entries.iter().map(|entry| entry.path.name().unwrap());
    names.map(ToString::to_string).collect()
}
