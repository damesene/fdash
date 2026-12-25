//! `../format` as a component for the tests of the JavaScript plugin (`../../tests`). Only for tests: it panics on a
//! handle it does not know.
#![expect(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "code of the tests: a wrong handle ends the test"
)]

wit_bindgen::generate!({ path: "wit", world: "testing" });

use std::cell::RefCell;
use std::pin::pin;
use std::task::{Context, Poll, Waker};

use exports::fdash::zip_testing::zip::{
    Candidates, Data, DecodedName, Failure, Guest, Node, Segment, UnicodePath, ZipRecord,
};
use fdash::zip_testing::host;
use fdash_zip_format as zip;

struct Testing;

/// Things a test holds, by their number.
struct Store<T>(RefCell<Vec<T>>);

impl<T> Store<T> {
    const fn new() -> Self {
        Self(RefCell::new(Vec::new()))
    }
    fn add(&self, value: T) -> u32 {
        self.0.borrow_mut().push(value);
        u32::try_from(self.0.borrow().len() - 1).unwrap()
    }
    fn with<R>(&self, at: u32, run: impl FnOnce(&mut T) -> R) -> R {
        run(&mut self.0.borrow_mut()[at as usize])
    }
}

thread_local! {
    static ENTRIES: Store<zip::EntryReader<Reader>> = const { Store::new() };
    static TREES: Store<zip::Tree> = const { Store::new() };
    static WRITERS: Store<zip::Writer> = const { Store::new() };
    static INFLATES: Store<zip::Inflate> = const { Store::new() };
    static DEFLATES: Store<zip::Deflate> = const { Store::new() };
    static CRCS: Store<crc32fast::Hasher> = const { Store::new() };
}

/// Its calls block, so every future that uses it is ready at once.
struct Reader(u32);

impl zip::ReadAt for Reader {
    type Error = ();
    async fn read(&self, offset: u64, length: u64) -> Result<Vec<u8>, ()> {
        host::read(self.0, offset, length).map_err(drop)
    }
}

fn ready<T>(future: impl Future<Output = T>) -> T {
    match pin!(future).poll(&mut Context::from_waker(Waker::noop())) {
        Poll::Ready(value) => value,
        Poll::Pending => unreachable!("nothing here waits"),
    }
}

fn format_failure(error: zip::FormatError) -> Failure {
    Failure::Format(error.0.into_owned())
}

fn failure(error: zip::Error<()>) -> Failure {
    match error {
        zip::Error::Format(error) => format_failure(error),
        zip::Error::Source(()) => Failure::Source,
    }
}

fn from_zip(name: &zip::Segment) -> Segment {
    match name {
        zip::Segment::Text(text) => Segment::Text((**text).to_owned()),
        zip::Segment::Bytes(text) => Segment::Bytes((**text).to_owned()),
    }
}

fn to_zip(name: &Segment) -> zip::Segment {
    match name {
        Segment::Text(text) => zip::Segment::Text(text.as_str().into()),
        Segment::Bytes(text) => zip::Segment::Bytes(text.as_str().into()),
    }
}

fn path(names: &[Segment]) -> Vec<zip::Segment> {
    names.iter().map(to_zip).collect()
}

fn data(data: Data) -> zip::Data {
    zip::Data {
        method: data.method,
        encrypted: data.encrypted,
        crc32: data.crc32,
        compressed_size: data.compressed_size,
        uncompressed_size: data.uncompressed_size,
        local_header_offset: data.local_header_offset,
    }
}

fn from_record(record: zip::Record) -> ZipRecord {
    ZipRecord {
        raw_name: record.raw_name,
        segments: record.segments.iter().map(from_zip).collect(),
        is_unsafe: record.is_unsafe,
        is_directory: record.is_directory,
        is_symlink: record.is_symlink,
        flags: record.flags,
        mtime_ms: record.mtime_ms,
        data: Data {
            method: record.data.method,
            encrypted: record.data.encrypted,
            crc32: record.data.crc32,
            compressed_size: record.data.compressed_size,
            uncompressed_size: record.data.uncompressed_size,
            local_header_offset: record.data.local_header_offset,
        },
    }
}

fn to_record(record: ZipRecord) -> zip::Record {
    zip::Record {
        segments: path(&record.segments),
        raw_name: record.raw_name,
        is_unsafe: record.is_unsafe,
        is_directory: record.is_directory,
        is_symlink: record.is_symlink,
        flags: record.flags,
        mtime_ms: record.mtime_ms,
        data: data(record.data),
    }
}

fn node(node: &zip::Node) -> Node {
    Node {
        name: from_zip(&node.name),
        is_directory: node.children().is_some(),
        mtime_ms: match node.kind {
            zip::NodeKind::File { mtime_ms, .. } => Some(mtime_ms),
            zip::NodeKind::Directory { mtime_ms, .. } => mtime_ms,
        },
    }
}

fn writer_failure(error: zip::WriterError) -> Failure {
    Failure::Other(error.0.into_owned())
}

impl Guest for Testing {
    fn read_index(reader: u32, size: u64, chunk: Option<u64>) -> Result<Vec<ZipRecord>, Failure> {
        let mut records = Vec::new();
        let chunk = chunk.unwrap_or(zip::CHUNK);
        ready(zip::read_index(&Reader(reader), size, chunk, |record| {
            records.push(from_record(record));
            Ok(())
        }))
        .map_err(failure)?;
        Ok(records)
    }
    fn open_entry(
        reader: u32,
        entry: Data,
        offset: Option<u64>,
        length: Option<u64>,
        chunk: Option<u64>,
    ) -> u32 {
        let range = zip::Range { offset, length };
        let chunk = chunk.unwrap_or(zip::CHUNK);
        let entry = zip::EntryReader::new(Reader(reader), data(entry), range, chunk);
        ENTRIES.with(|entries| entries.add(entry))
    }
    fn next(entry: u32) -> Result<Option<Vec<u8>>, Failure> {
        ENTRIES.with(|entries| entries.with(entry, |entry| ready(entry.next()).map_err(failure)))
    }

    fn tree_new(records: Vec<ZipRecord>) -> u32 {
        let mut tree = zip::Tree::new(&zip::Budget::new(usize::MAX));
        for record in records {
            tree.add(to_record(record)).unwrap();
        }
        TREES.with(|trees| trees.add(tree))
    }
    fn tree_skipped(tree: u32) -> u64 {
        TREES.with(|trees| trees.with(tree, |tree| tree.skipped()))
    }
    fn tree_node(tree: u32, at: Vec<Segment>) -> Option<Node> {
        TREES.with(|trees| {
            trees.with(tree, |tree| {
                tree.find(&path(&at)).and_then(|id| tree.node(id)).map(node)
            })
        })
    }
    fn tree_children(tree: u32, at: Vec<Segment>) -> Option<Vec<Node>> {
        TREES.with(|trees| {
            trees.with(tree, |tree| {
                let folder = tree.node(tree.find(&path(&at))?)?;
                let children = folder.children()?.iter();
                Some(children.filter_map(|id| tree.node(*id)).map(node).collect())
            })
        })
    }

    fn writer_new(force_zip64: bool) -> u32 {
        let writer = if force_zip64 {
            zip::Writer::with_zip64()
        } else {
            zip::Writer::default()
        };
        WRITERS.with(|writers| writers.add(writer))
    }
    fn writer_written(writer: u32) -> u64 {
        WRITERS.with(|writers| writers.with(writer, |writer| writer.bytes_written()))
    }
    fn writer_directory(writer: u32, at: Vec<Segment>, mtime_ms: i64) -> Result<Vec<u8>, Failure> {
        let run = |writer: &mut zip::Writer| writer.directory(&path(&at), mtime_ms);
        WRITERS
            .with(|writers| writers.with(writer, run))
            .map_err(writer_failure)
    }
    fn writer_begin(
        writer: u32,
        at: Vec<Segment>,
        mtime_ms: i64,
        size: u64,
        store: bool,
    ) -> Result<Vec<u8>, Failure> {
        let run = |writer: &mut zip::Writer| writer.begin_file(&path(&at), mtime_ms, size, store);
        WRITERS
            .with(|writers| writers.with(writer, run))
            .map_err(writer_failure)
    }
    fn writer_data(writer: u32, data: Vec<u8>) -> Vec<u8> {
        WRITERS.with(|writers| writers.with(writer, |writer| writer.data(data)))
    }
    fn writer_end(writer: u32) -> Result<Vec<u8>, Failure> {
        WRITERS
            .with(|writers| writers.with(writer, |writer| writer.end_file()))
            .map_err(writer_failure)
    }
    fn writer_finish(writer: u32) -> Vec<u8> {
        WRITERS.with(|writers| writers.with(writer, |writer| writer.finish()))
    }

    fn inflate_new() -> u32 {
        INFLATES.with(|inflates| inflates.add(zip::Inflate::default()))
    }
    fn inflate_put(inflate: u32, data: Vec<u8>) {
        INFLATES.with(|inflates| inflates.with(inflate, |inflate| inflate.put(data)));
    }
    fn inflate_step(inflate: u32) -> Result<Option<Vec<u8>>, Failure> {
        match INFLATES.with(|inflates| inflates.with(inflate, |inflate| inflate.step())) {
            Ok(zip::Inflated::Data(data)) => Ok(Some(data)),
            Ok(zip::Inflated::Hungry) => Ok(None),
            Err(error) => Err(format_failure(error)),
        }
    }
    fn inflate_end(inflate: u32) -> Result<(), Failure> {
        INFLATES
            .with(|inflates| inflates.with(inflate, |inflate| inflate.end()))
            .map_err(format_failure)
    }
    fn deflate_new() -> u32 {
        DEFLATES.with(|deflates| deflates.add(zip::Deflate::default()))
    }
    fn deflate_push(deflate: u32, data: Vec<u8>) -> Vec<u8> {
        let mut ready = Vec::new();
        DEFLATES.with(|deflates| deflates.with(deflate, |deflate| deflate.push(&data, &mut ready)));
        ready
    }
    fn deflate_end(deflate: u32) -> Vec<u8> {
        let mut rest = Vec::new();
        DEFLATES.with(|deflates| deflates.with(deflate, |deflate| deflate.end(&mut rest)));
        rest
    }

    fn crc32_new() -> u32 {
        CRCS.with(|crcs| crcs.add(crc32fast::Hasher::new()))
    }
    fn crc32_update(crc: u32, data: Vec<u8>) {
        CRCS.with(|crcs| crcs.with(crc, |crc| crc.update(&data)));
    }
    fn crc32_digest(crc: u32) -> u32 {
        CRCS.with(|crcs| crcs.with(crc, |crc| crc.clone().finalize()))
    }

    fn decode_cp437(data: Vec<u8>) -> String {
        zip::decode_cp437(&data)
    }
    fn to_segment(data: Vec<u8>) -> Segment {
        from_zip(&zip::Segment::from_bytes(&data))
    }
    fn from_segment(name: Segment) -> Option<Vec<u8>> {
        to_zip(&name).to_bytes()
    }
    fn decode_entry_name(raw: Vec<u8>, flags: u16, unicode: Option<UnicodePath>) -> DecodedName {
        let unicode = unicode.as_ref().map(|path| zip::UnicodePath {
            name_crc32: path.name_crc32,
            name: &path.name,
        });
        let name = zip::decode_entry_name(&raw, flags, unicode);
        DecodedName {
            segments: name.segments.iter().map(from_zip).collect(),
            is_directory: name.is_directory,
            is_unsafe: name.is_unsafe,
        }
    }
    fn encode_entry_name(at: Vec<Segment>, is_directory: bool) -> Result<Vec<u8>, String> {
        zip::encode_entry_name(&path(&at), is_directory).map_err(|error| error.0.into_owned())
    }
    fn is_precompressed(name: Segment) -> bool {
        zip::is_precompressed(&to_zip(&name))
    }

    fn find_extra_field(extra: Vec<u8>, id: u16) -> Option<Vec<u8>> {
        zip::find_extra_field(&extra, id).map(<[u8]>::to_vec)
    }
    fn apply_zip64(extra: Vec<u8>, values: Candidates) -> Result<Candidates, Failure> {
        let values = zip::Zip64Candidates {
            uncompressed_size: values.uncompressed_size,
            compressed_size: values.compressed_size,
            local_header_offset: values.local_header_offset,
        };
        let values = zip::apply_zip64(&extra, values).map_err(format_failure)?;
        Ok(Candidates {
            uncompressed_size: values.uncompressed_size,
            compressed_size: values.compressed_size,
            local_header_offset: values.local_header_offset,
        })
    }
    fn timestamp_mtime_ms(extra: Vec<u8>) -> Option<i64> {
        zip::timestamp_mtime_ms(&extra)
    }
    fn unicode_path_field(extra: Vec<u8>) -> Option<UnicodePath> {
        zip::unicode_path(&extra).map(|path| UnicodePath {
            name_crc32: path.name_crc32,
            name: path.name.to_vec(),
        })
    }
}

export!(Testing);
