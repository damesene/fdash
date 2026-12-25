//! The functions of the format as the tests call them.
#![expect(
    clippy::unwrap_used,
    clippy::indexing_slicing,
    reason = "code of the tests: a wrong handle ends the test"
)]

use std::cell::RefCell;

use fdash_plugin_parts::{Bytes, ask, ready};
use fdash_zip_format as zip;

use crate::types::{
    Candidates, Data, DecodedName, Failure, Node, Segment, UnicodePath, ZipRecord, data,
    from_record, from_zip, node, path, to_record, to_zip,
};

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

/// The archive a test reads, numbered by the test, which keeps the error of a read itself.
struct Reader(u32);

impl zip::ReadAt for Reader {
    type Error = ();
    async fn read(&self, offset: u64, length: u64) -> Result<Vec<u8>, ()> {
        let bytes = ask::<Bytes>("read", (self.0, offset, length));
        bytes.map(|bytes| bytes.0).map_err(drop)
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

fn writer_failure(error: zip::WriterError) -> Failure {
    Failure::Other(error.0.into_owned())
}

pub fn read_index(reader: u32, size: u64, chunk: Option<u64>) -> Result<Vec<ZipRecord>, Failure> {
    let mut records = Vec::new();
    let chunk = chunk.unwrap_or(zip::CHUNK);
    ready(zip::read_index(&Reader(reader), size, chunk, |record| {
        records.push(from_record(record));
        Ok(())
    }))
    .map_err(failure)?;
    Ok(records)
}

pub fn open_entry(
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

pub fn next(entry: u32) -> Result<Option<Vec<u8>>, Failure> {
    ENTRIES.with(|entries| entries.with(entry, |entry| ready(entry.next()).map_err(failure)))
}

pub fn tree_new(records: Vec<ZipRecord>) -> u32 {
    let mut tree = zip::Tree::new(&zip::Budget::new(usize::MAX));
    for record in records {
        tree.add(to_record(record)).unwrap();
    }
    TREES.with(|trees| trees.add(tree))
}

pub fn tree_skipped(tree: u32) -> u64 {
    TREES.with(|trees| trees.with(tree, |tree| tree.skipped()))
}

pub fn tree_node(tree: u32, at: Vec<Segment>) -> Option<Node> {
    TREES.with(|trees| {
        trees.with(tree, |tree| {
            tree.find(&path(&at)).and_then(|id| tree.node(id)).map(node)
        })
    })
}

pub fn tree_children(tree: u32, at: Vec<Segment>) -> Option<Vec<Node>> {
    TREES.with(|trees| {
        trees.with(tree, |tree| {
            let folder = tree.node(tree.find(&path(&at))?)?;
            let children = folder.children()?.iter();
            Some(children.filter_map(|id| tree.node(*id)).map(node).collect())
        })
    })
}

pub fn writer_new(force_zip64: bool) -> u32 {
    let writer = if force_zip64 {
        zip::Writer::with_zip64()
    } else {
        zip::Writer::default()
    };
    WRITERS.with(|writers| writers.add(writer))
}

pub fn writer_written(writer: u32) -> u64 {
    WRITERS.with(|writers| writers.with(writer, |writer| writer.bytes_written()))
}

pub fn writer_directory(writer: u32, at: Vec<Segment>, mtime_ms: i64) -> Result<Vec<u8>, Failure> {
    let run = |writer: &mut zip::Writer| writer.directory(&path(&at), mtime_ms);
    WRITERS
        .with(|writers| writers.with(writer, run))
        .map_err(writer_failure)
}

pub fn writer_begin(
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

pub fn writer_data(writer: u32, data: Vec<u8>) -> Vec<u8> {
    WRITERS.with(|writers| writers.with(writer, |writer| writer.data(data)))
}

pub fn writer_end(writer: u32) -> Result<Vec<u8>, Failure> {
    WRITERS
        .with(|writers| writers.with(writer, |writer| writer.end_file()))
        .map_err(writer_failure)
}

pub fn writer_finish(writer: u32) -> Vec<u8> {
    WRITERS.with(|writers| writers.with(writer, |writer| writer.finish()))
}

pub fn inflate_new() -> u32 {
    INFLATES.with(|inflates| inflates.add(zip::Inflate::default()))
}

pub fn inflate_put(inflate: u32, data: Vec<u8>) {
    INFLATES.with(|inflates| inflates.with(inflate, |inflate| inflate.put(data)));
}

pub fn inflate_step(inflate: u32) -> Result<Option<Vec<u8>>, Failure> {
    match INFLATES.with(|inflates| inflates.with(inflate, |inflate| inflate.step())) {
        Ok(zip::Inflated::Data(data)) => Ok(Some(data)),
        Ok(zip::Inflated::Hungry) => Ok(None),
        Err(error) => Err(format_failure(error)),
    }
}

pub fn inflate_end(inflate: u32) -> Result<(), Failure> {
    INFLATES
        .with(|inflates| inflates.with(inflate, |inflate| inflate.end()))
        .map_err(format_failure)
}

pub fn deflate_new() -> u32 {
    DEFLATES.with(|deflates| deflates.add(zip::Deflate::default()))
}

pub fn deflate_push(deflate: u32, data: Vec<u8>) -> Vec<u8> {
    let mut ready = Vec::new();
    DEFLATES.with(|deflates| deflates.with(deflate, |deflate| deflate.push(&data, &mut ready)));
    ready
}

pub fn deflate_end(deflate: u32) -> Vec<u8> {
    let mut rest = Vec::new();
    DEFLATES.with(|deflates| deflates.with(deflate, |deflate| deflate.end(&mut rest)));
    rest
}

pub fn crc32_new() -> u32 {
    CRCS.with(|crcs| crcs.add(crc32fast::Hasher::new()))
}

pub fn crc32_update(crc: u32, data: Vec<u8>) {
    CRCS.with(|crcs| crcs.with(crc, |crc| crc.update(&data)));
}

pub fn crc32_digest(crc: u32) -> u32 {
    CRCS.with(|crcs| crcs.with(crc, |crc| crc.clone().finalize()))
}

pub fn decode_cp437(data: Vec<u8>) -> String {
    zip::decode_cp437(&data)
}

pub fn to_segment(data: Vec<u8>) -> Segment {
    from_zip(&zip::Segment::from_bytes(&data))
}

pub fn from_segment(name: Segment) -> Option<Vec<u8>> {
    to_zip(&name).to_bytes()
}

pub fn decode_entry_name(raw: Vec<u8>, flags: u16, unicode: Option<UnicodePath>) -> DecodedName {
    let unicode = unicode.as_ref().map(|path| zip::UnicodePath {
        name_crc32: path.name_crc32,
        name: &path.name.0,
    });
    let name = zip::decode_entry_name(&raw, flags, unicode);
    DecodedName {
        segments: name.segments.iter().map(from_zip).collect(),
        is_directory: name.is_directory,
        is_unsafe: name.is_unsafe,
    }
}

pub fn encode_entry_name(at: Vec<Segment>, is_directory: bool) -> Result<Vec<u8>, String> {
    zip::encode_entry_name(&path(&at), is_directory).map_err(|error| error.0.into_owned())
}

pub fn is_precompressed(name: Segment) -> bool {
    zip::is_precompressed(&to_zip(&name))
}

pub fn find_extra_field(extra: Vec<u8>, id: u16) -> Option<Vec<u8>> {
    zip::find_extra_field(&extra, id).map(<[u8]>::to_vec)
}

pub fn apply_zip64(extra: Vec<u8>, values: Candidates) -> Result<Candidates, Failure> {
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

pub fn timestamp_mtime_ms(extra: Vec<u8>) -> Option<i64> {
    zip::timestamp_mtime_ms(&extra)
}

pub fn unicode_path_field(extra: Vec<u8>) -> Option<UnicodePath> {
    zip::unicode_path(&extra).map(|path| UnicodePath {
        name_crc32: path.name_crc32,
        name: Bytes(path.name.to_vec()),
    })
}
