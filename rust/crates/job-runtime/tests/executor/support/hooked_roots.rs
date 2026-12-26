//! Roots that ask the test around every call.

use std::fmt;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};

use fdash_application::ports::{
    BlockingRoots, BlockingVfs, ByteReader, CancelSignal, FileReplacement, FileWriter, ListOptions,
    NewTime, NotCarried, OpenedContent, OriginalFile, ReadOptions, RenameOptions, WriteOptions,
};
use fdash_domain::{
    DirectoryListing, DomainError, DomainErrorCode, Entry, RootCapabilities, RootId, VfsPath,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Call {
    List,
    Stat,
    FolderLineage,
    Read,
    FreeSpace,
    Mkdir,
    Write,
    Symlink,
    /// `path` is the target.
    Rename,
    Sync,
    Remove,
}

impl Call {
    pub(crate) fn changes_files(self) -> bool {
        matches!(
            self,
            Self::Mkdir | Self::Write | Self::Symlink | Self::Rename | Self::Remove
        )
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum When {
    Before,
    /// After it succeeded.
    After,
}

/// One call of a provider: what, on which path, and whether it is about to run or did.
#[derive(Debug, Clone, Copy)]
pub(crate) struct Moment<'p> {
    pub(crate) call: Call,
    pub(crate) path: &'p VfsPath,
    pub(crate) when: When,
}

type Hook = dyn Fn(Moment<'_>) -> Result<(), DomainError> + Send + Sync;
type ChangeEntry = dyn Fn(&mut Entry) + Send + Sync;

/// Roots that ask `hook` around every call: its error is the answer of the call.
#[derive(Clone)]
pub(crate) struct HookedRoots {
    inner: Arc<dyn BlockingRoots>,
    hook: Arc<Hook>,
    change_entry: Arc<ChangeEntry>,
    are_apart: bool,
    hides_devices: Arc<AtomicBool>,
    knows_same_entries: bool,
    syncs: bool,
    loses: Option<NotCarried>,
    /// Bytes read from files.
    pub(crate) bytes_read: Arc<AtomicU64>,
}

impl fmt::Debug for HookedRoots {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter
            .debug_tuple("HookedRoots")
            .field(&self.inner)
            .finish()
    }
}

impl HookedRoots {
    pub(crate) fn new(
        inner: Arc<dyn BlockingRoots>,
        hook: impl Fn(Moment<'_>) -> Result<(), DomainError> + Send + Sync + 'static,
    ) -> Self {
        Self {
            inner,
            hook: Arc::new(hook),
            change_entry: Arc::new(|_| ()),
            are_apart: false,
            hides_devices: Arc::default(),
            knows_same_entries: true,
            syncs: true,
            loses: None,
            bytes_read: Arc::default(),
        }
    }

    /// Changes what `stat` answers.
    pub(crate) fn with_entries(
        mut self,
        change: impl Fn(&mut Entry) + Send + Sync + 'static,
    ) -> Self {
        self.change_entry = Arc::new(change);
        self
    }

    /// Two folders of one disk answer like roots on two disks: no rename leads across.
    pub(crate) fn apart(mut self) -> Self {
        self.are_apart = true;
        self
    }

    /// While `hides` is set no device can be read, so no two paths are known to be on one.
    pub(crate) fn hiding_devices(mut self, hides: &Arc<AtomicBool>) -> Self {
        self.hides_devices = Arc::clone(hides);
        self
    }

    /// Never tells that two paths lead to one item.
    pub(crate) fn without_same_entry(mut self) -> Self {
        self.knows_same_entries = false;
        self
    }

    /// Without the requests to write to the disk itself, most of the time of a small file. A killed
    /// process does not need them, only a power cut does, which no test here plays. What asks for them,
    /// and in which order, is proved by `step_order`.
    pub(crate) fn without_disk_sync(mut self) -> Self {
        self.syncs = false;
        self
    }

    /// No new version of a file takes over `part` of the old one.
    pub(crate) fn losing(mut self, part: NotCarried) -> Self {
        self.loses = Some(part);
        self
    }

    fn around<T>(
        &self,
        call: Call,
        path: &VfsPath,
        run: impl FnOnce() -> Result<T, DomainError>,
    ) -> Result<T, DomainError> {
        let moment = |when| Moment { call, path, when };
        (self.hook)(moment(When::Before))?;
        let answer = run()?;
        (self.hook)(moment(When::After))?;
        Ok(answer)
    }
}

impl BlockingRoots for HookedRoots {
    fn provider(&self, id: &RootId) -> Result<Arc<dyn BlockingVfs>, DomainError> {
        Ok(Arc::new(HookedVfs {
            inner: self.inner.provider(id)?,
            roots: self.clone(),
        }))
    }

    fn same_device(&self, a: &VfsPath, b: &VfsPath) -> bool {
        let is_hidden = self.hides_devices.load(Ordering::Relaxed);
        (!self.are_apart || a.root_id() == b.root_id())
            && !is_hidden
            && self.inner.same_device(a, b)
    }

    fn same_entry(&self, a: &VfsPath, b: &VfsPath) -> Result<bool, DomainError> {
        Ok(self.knows_same_entries && self.inner.same_entry(a, b)?)
    }

    fn rename_across_roots(
        &self,
        from: &VfsPath,
        to: &VfsPath,
        options: &RenameOptions,
    ) -> Result<(), DomainError> {
        if self.are_apart {
            let message = "Two devices";
            return Err(DomainError::new(DomainErrorCode::Unsupported, message));
        }
        let rename = || self.inner.rename_across_roots(from, to, options);
        self.around(Call::Rename, to, rename)
    }
}

#[derive(Debug)]
struct HookedVfs {
    inner: Arc<dyn BlockingVfs>,
    roots: HookedRoots,
}

impl BlockingVfs for HookedVfs {
    fn root(&self) -> &VfsPath {
        self.inner.root()
    }

    fn capabilities(&self) -> &RootCapabilities {
        self.inner.capabilities()
    }

    fn list(&self, dir: &VfsPath, options: &ListOptions) -> Result<DirectoryListing, DomainError> {
        let list = || self.inner.list(dir, options);
        self.roots.around(Call::List, dir, list)
    }

    fn stat(&self, path: &VfsPath) -> Result<Entry, DomainError> {
        let stat = || self.inner.stat(path);
        let mut entry = self.roots.around(Call::Stat, path, stat)?;
        (self.roots.change_entry)(&mut entry);
        Ok(entry)
    }

    fn folder_lineage(&self, dir: &VfsPath) -> Result<Vec<String>, DomainError> {
        let lineage = || self.inner.folder_lineage(dir);
        self.roots.around(Call::FolderLineage, dir, lineage)
    }

    fn read(
        &self,
        path: &VfsPath,
        options: ReadOptions,
    ) -> Result<OpenedContent<Box<dyn ByteReader>>, DomainError> {
        let read = || self.inner.read(path, options);
        let OpenedContent { data, opened } = self.roots.around(Call::Read, path, read)?;
        let read = Arc::clone(&self.roots.bytes_read);
        let data = Box::new(CountedReader { data, read });
        Ok(OpenedContent { data, opened })
    }

    fn free_space(&self, dir: &VfsPath) -> Result<Option<u64>, DomainError> {
        let free_space = || self.inner.free_space(dir);
        self.roots.around(Call::FreeSpace, dir, free_space)
    }

    fn mkdir(&self, path: &VfsPath, confine_to: Option<&VfsPath>) -> Result<(), DomainError> {
        let mkdir = || self.inner.mkdir(path, confine_to);
        self.roots.around(Call::Mkdir, path, mkdir)
    }

    fn write(
        &self,
        path: &VfsPath,
        data: &mut dyn ByteReader,
        options: &WriteOptions,
    ) -> Result<(), DomainError> {
        let write = || self.inner.write(path, data, options);
        self.roots.around(Call::Write, path, write)
    }

    fn create(
        self: Arc<Self>,
        path: &VfsPath,
        options: &WriteOptions,
    ) -> Result<Box<dyn FileWriter>, DomainError> {
        let create = || Arc::clone(&self.inner).create(path, options);
        self.roots.around(Call::Write, path, create)
    }

    fn open_to_replace(&self, path: &VfsPath) -> Result<Box<dyn FileReplacement>, DomainError> {
        let open = || self.inner.open_to_replace(path);
        Ok(Box::new(HookedReplacement {
            inner: self.roots.around(Call::Read, path, open)?,
            roots: self.roots.clone(),
            path: path.clone(),
            partial: None,
        }))
    }

    fn symlink(&self, path: &VfsPath, target: &VfsPath) -> Result<(), DomainError> {
        let symlink = || self.inner.symlink(path, target);
        self.roots.around(Call::Symlink, path, symlink)
    }

    fn rename(
        &self,
        from: &VfsPath,
        to: &VfsPath,
        options: &RenameOptions,
    ) -> Result<(), DomainError> {
        let rename = || self.inner.rename(from, to, options);
        self.roots.around(Call::Rename, to, rename)
    }

    fn sync(&self, paths: &[VfsPath]) -> Result<(), DomainError> {
        let sync = || {
            if self.roots.syncs {
                self.inner.sync(paths)
            } else {
                Ok(())
            }
        };
        self.roots.around(Call::Sync, paths.first().unwrap(), sync)
    }

    fn remove(&self, path: &VfsPath, recursive: bool) -> Result<(), DomainError> {
        let remove = || self.inner.remove(path, recursive);
        self.roots.around(Call::Remove, path, remove)
    }
}

/// Asks around the calls that change something, with the path they change.
#[derive(Debug)]
struct HookedReplacement {
    inner: Box<dyn FileReplacement>,
    roots: HookedRoots,
    path: VfsPath,
    partial: Option<VfsPath>,
}

impl FileReplacement for HookedReplacement {
    fn original(&self) -> OriginalFile {
        self.inner.original()
    }

    fn read_original(&self, buffer: &mut [u8], position: u64) -> Result<usize, DomainError> {
        let length = self.inner.read_original(buffer, position)?;
        let read = &self.roots.bytes_read;
        read.fetch_add(length as u64, Ordering::Relaxed);
        Ok(length)
    }

    fn begin(&mut self, partial: &VfsPath) -> Result<(), DomainError> {
        self.partial = Some(partial.clone());
        let begin = || self.inner.begin(partial);
        self.roots.around(Call::Write, partial, begin)
    }

    fn write(&mut self, bytes: &[u8]) -> Result<(), DomainError> {
        let partial = self.partial.as_ref().unwrap();
        let write = || self.inner.write(bytes);
        self.roots.around(Call::Write, partial, write)
    }

    fn seal(
        &mut self,
        time: NewTime,
        signal: &CancelSignal,
    ) -> Result<Vec<NotCarried>, DomainError> {
        let partial = self.partial.as_ref().unwrap();
        let seal = || self.inner.seal(time, signal);
        let mut lost = self.roots.around(Call::Sync, partial, seal)?;
        lost.extend(self.roots.loses);
        Ok(lost)
    }

    fn put_in_place(self: Box<Self>) -> Result<(), DomainError> {
        let Self {
            inner, roots, path, ..
        } = *self;
        roots.around(Call::Rename, &path, || inner.put_in_place())
    }
}

#[derive(Debug)]
struct CountedReader {
    data: Box<dyn ByteReader>,
    read: Arc<AtomicU64>,
}

impl ByteReader for CountedReader {
    fn read(&mut self, buffer: &mut [u8]) -> Result<usize, DomainError> {
        let length = self.data.read(buffer)?;
        self.read.fetch_add(length as u64, Ordering::Relaxed);
        Ok(length)
    }
}
