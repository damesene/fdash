//! The zip format: reading through ranged reads and writing front to back, both in bounded memory. Knows neither
//! fdash nor how its caller waits: reading asks a [`ReadAt`], writing returns the bytes.

mod budget;
mod bytes;
mod central_directory;
mod chunked_cursor;
mod compression;
mod cp437;
mod dos_time;
mod end_records;
mod entry;
mod entry_reader;
mod error;
mod extra_fields;
mod names;
mod precompressed;
mod segment;
mod tree;
mod writer;
mod writer_records;

pub use budget::Budget;
pub use bytes::ReadAt;
pub use central_directory::{CHUNK, read_index};
pub use compression::{Deflate, Inflate, Inflated};
pub use cp437::decode_cp437;
pub use dos_time::{DosDateTime, dos_to_ms, ms_to_dos};
pub use entry::{Data, Record};
pub use entry_reader::{EntryReader, Range};
pub use error::{Error, FormatError};
pub use extra_fields::{
    Zip64Candidates, apply_zip64, find_extra_field, timestamp_mtime_ms, unicode_path,
};
pub use names::{DecodedName, NameError, UnicodePath, decode_entry_name, encode_entry_name};
pub use precompressed::is_precompressed;
pub use segment::Segment;
pub use tree::{Node, NodeId, NodeKind, Tree};
pub use writer::{Writer, WriterError};
