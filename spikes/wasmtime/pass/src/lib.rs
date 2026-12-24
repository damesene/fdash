//! A `.pass` file as a folder with one file in it, which is that file again. Other calls run while one waits, and
//! `read` answers before it writes.

wit_bindgen::generate!({
    inline: r#"
        package fdash:pass;

        world pass {
            include fdash:plugin/base@0.5.0;
            export fdash:plugin/vfs@0.5.0;
        }
    "#,
    path: "../../../packages/contracts/wit",
    world: "fdash:pass/pass",
    generate_all,
});

use std::cell::RefCell;
use std::collections::HashMap;

use exports::fdash::plugin::lifecycle::{self, Activation, HelloReply, HostHello};
use exports::fdash::plugin::vfs::{self, MountInfo, MountRequest};
use fdash::plugin::types::{
    CallInfo, Entry, EntryKind, ErrorCode, Listing, PathSegment, PluginError,
};
use fdash::plugin::{bytes, source};

const PIECE: u64 = 1 << 20;

thread_local! {
    static SIZES: RefCell<HashMap<u32, u64>> = RefCell::default();
}

struct Plugin;

fn size_of(mount: u32) -> Result<u64, PluginError> {
    let size = SIZES.with_borrow(|sizes| sizes.get(&mount).copied());
    size.ok_or_else(|| PluginError {
        code: ErrorCode::NotFound,
        message: "This mount is not open".to_owned(),
        details: None,
    })
}

fn inner(size: u64) -> Entry {
    Entry {
        name: PathSegment::Text("inner.pass".to_owned()),
        kind: EntryKind::File,
        size: Some(size),
        mtime_ms: None,
        child_count: None,
    }
}

async fn piece(call: u32, mount: u32, offset: u64, length: u64) -> Result<Vec<u8>, PluginError> {
    let stream = source::read(call, mount, offset, length).await?;
    let mut all = Vec::new();
    loop {
        let part = bytes::read(stream, PIECE as u32).await?;
        if part.is_empty() {
            return Ok(all);
        }
        all.extend_from_slice(&part);
    }
}

async fn copy(
    call: u32,
    mount: u32,
    mut at: u64,
    end: u64,
    stream: u32,
) -> Result<(), PluginError> {
    while at < end {
        let part = piece(call, mount, at, PIECE.min(end - at)).await?;
        at += part.len() as u64;
        bytes::write(stream, part).await?;
    }
    bytes::finish(stream).await
}

impl lifecycle::Guest for Plugin {
    async fn hello(_hello: HostHello) -> Result<HelloReply, PluginError> {
        Ok(HelloReply {
            sdk_version: "0.5.0".to_owned(),
            requires: vec!["vfs.provider".to_owned()],
            uses: Vec::new(),
        })
    }
    async fn activate(_activation: Activation) -> Result<(), PluginError> {
        Ok(())
    }
    async fn deactivate() -> Result<(), PluginError> {
        Ok(())
    }
}

impl vfs::Guest for Plugin {
    /// Reads the first byte, as a provider reads the directory of an archive.
    async fn open(call: CallInfo, request: MountRequest) -> Result<MountInfo, PluginError> {
        piece(call.id, request.mount, 0, 1).await?;
        SIZES.with_borrow_mut(|sizes| sizes.insert(request.mount, request.source_size));
        Ok(MountInfo { root: None })
    }

    async fn stat(
        _call: CallInfo,
        mount: u32,
        path: Vec<PathSegment>,
    ) -> Result<Entry, PluginError> {
        let size = size_of(mount)?;
        Ok(if path.is_empty() {
            Entry {
                name: PathSegment::Text(String::new()),
                kind: EntryKind::Directory,
                ..inner(0)
            }
        } else {
            inner(size)
        })
    }

    async fn list_dir(
        _call: CallInfo,
        mount: u32,
        _path: Vec<PathSegment>,
        _cursor: Option<String>,
    ) -> Result<Listing, PluginError> {
        Ok(Listing {
            entries: vec![inner(size_of(mount)?)],
            cursor: None,
        })
    }

    /// Answers with the stream; the bytes follow, while other calls are answered.
    async fn read(
        call: CallInfo,
        mount: u32,
        _path: Vec<PathSegment>,
        offset: Option<u64>,
        length: Option<u64>,
    ) -> Result<u32, PluginError> {
        let size = size_of(mount)?;
        let at = offset.unwrap_or(0);
        let end = length.map_or(size, |length| size.min(at + length));
        let stream = bytes::open(call.id).await?;
        wit_bindgen::spawn_local(async move {
            if copy(call.id, mount, at, end, stream).await.is_err() {
                bytes::abort(stream);
            }
        });
        Ok(stream)
    }

    async fn close(_call: CallInfo, mount: u32) -> Result<(), PluginError> {
        SIZES.with_borrow_mut(|sizes| sizes.remove(&mount));
        Ok(())
    }
}

export!(Plugin);
