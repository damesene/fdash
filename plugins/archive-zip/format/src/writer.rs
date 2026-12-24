//! Writes an archive front to back, without seeking.

use std::borrow::Cow;

use crc32fast::Hasher;

use crate::compression::Deflate;
use crate::entry_reader::{METHOD_DEFLATE, METHOD_STORED};
use crate::names::{FLAG_UTF8, NameError, encode_entry_name};
use crate::segment::Segment;
use crate::writer_records::{
    Fields, Summary, Written, data_descriptor, end_records, local_header, put_central_record,
};

const FLAG_DATA_DESCRIPTOR: u16 = 0x0008;
/// Files announced at least this large get ZIP64 local headers and data descriptors.
const ZIP64_THRESHOLD: u64 = 0xffff_0000;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WriterError(pub Cow<'static, str>);

impl From<NameError> for WriterError {
    fn from(error: NameError) -> Self {
        Self(error.0)
    }
}

struct File {
    fields: Fields,
    offset: u64,
    data_start: u64,
    size: u64,
    crc: Hasher,
    /// None: stored.
    deflate: Option<Deflate>,
}

/// Every call gives the bytes that come next in the archive: an entry is a local header, its data and a data
/// descriptor; [`Writer::finish`] gives the central directory and the end records. What it keeps is the central
/// directory, about 60 bytes and the name per entry.
#[derive(Default)]
pub struct Writer {
    written: u64,
    central: Vec<u8>,
    entry_count: u64,
    file: Option<File>,
    force_zip64: bool,
}

impl Writer {
    /// For tests: ZIP64 records everywhere, as `zip -fz` writes them, while sizes are small.
    pub fn with_zip64() -> Self {
        Self {
            force_zip64: true,
            ..Self::default()
        }
    }

    /// Bytes given out so far.
    pub fn bytes_written(&self) -> u64 {
        self.written
    }

    fn give(&mut self, bytes: Vec<u8>) -> Vec<u8> {
        self.written += bytes.len() as u64;
        bytes
    }

    fn name(segments: &[Segment], is_directory: bool) -> Result<Vec<u8>, WriterError> {
        let name = encode_entry_name(segments, is_directory)?;
        if name.len() > usize::from(u16::MAX) {
            return Err(WriterError(Cow::Borrowed(
                "A path is too long for a zip archive",
            )));
        }
        Ok(name)
    }

    pub fn directory(
        &mut self,
        segments: &[Segment],
        mtime_ms: i64,
    ) -> Result<Vec<u8>, WriterError> {
        let fields = Fields {
            name: Self::name(segments, true)?,
            flags: FLAG_UTF8,
            method: METHOD_STORED,
            mtime_ms,
            zip64: self.force_zip64,
        };
        let written = Written {
            offset: self.written,
            ..Written::default()
        };
        put_central_record(&mut self.central, &fields, written, true, self.force_zip64);
        self.entry_count += 1;
        Ok(self.give(local_header(&fields)))
    }

    /// Starts a file; [`Writer::data`] and [`Writer::end_file`] follow. `size` (from stat) decides only whether the
    /// entry is written as ZIP64; the data may have another length, but a file that was announced smaller fails once
    /// it grows to 4 GiB. An empty file is always stored.
    pub fn begin_file(
        &mut self,
        segments: &[Segment],
        mtime_ms: i64,
        size: u64,
        store: bool,
    ) -> Result<Vec<u8>, WriterError> {
        let store = store || size == 0;
        let fields = Fields {
            name: Self::name(segments, false)?,
            flags: FLAG_UTF8 | FLAG_DATA_DESCRIPTOR,
            method: if store { METHOD_STORED } else { METHOD_DEFLATE },
            mtime_ms,
            zip64: self.force_zip64 || size >= ZIP64_THRESHOLD,
        };
        let offset = self.written;
        let header = self.give(local_header(&fields));
        self.file = Some(File {
            fields,
            offset,
            data_start: self.written,
            size: 0,
            crc: Hasher::new(),
            deflate: (!store).then(Deflate::default),
        });
        Ok(header)
    }

    /// The next bytes of the file; what is ready of them in the archive, possibly nothing.
    pub fn data(&mut self, data: Vec<u8>) -> Vec<u8> {
        let Some(file) = &mut self.file else {
            debug_assert!(false, "no file is open");
            return Vec::new();
        };
        file.crc.update(&data);
        file.size += data.len() as u64;
        let ready = match &mut file.deflate {
            None => data,
            Some(deflate) => {
                let mut ready = Vec::new();
                deflate.push(&data, &mut ready);
                ready
            }
        };
        self.give(ready)
    }

    pub fn end_file(&mut self) -> Result<Vec<u8>, WriterError> {
        let Some(mut file) = self.file.take() else {
            debug_assert!(false, "no file is open");
            return Ok(Vec::new());
        };
        let mut rest = Vec::new();
        if let Some(deflate) = &mut file.deflate {
            deflate.end(&mut rest);
        }
        let mut rest = self.give(rest);
        let written = Written {
            crc32: file.crc.finalize(),
            compressed_size: self.written - file.data_start,
            uncompressed_size: file.size,
            offset: file.offset,
        };
        let zip64 = file.fields.zip64;
        let largest = written.compressed_size.max(written.uncompressed_size);
        if !zip64 && largest >= u64::from(u32::MAX) {
            return Err(WriterError(Cow::Borrowed(
                "The file grew past 4 GiB after it was announced smaller; the archive cannot hold it",
            )));
        }
        put_central_record(
            &mut self.central,
            &file.fields,
            written,
            false,
            self.force_zip64,
        );
        self.entry_count += 1;
        let descriptor = self.give(data_descriptor(written, zip64));
        rest.extend_from_slice(&descriptor);
        Ok(rest)
    }

    /// The central directory and the end records. Nothing can follow.
    pub fn finish(&mut self) -> Vec<u8> {
        let mut rest = std::mem::take(&mut self.central);
        let summary = Summary {
            entry_count: self.entry_count,
            offset: self.written,
            size: rest.len() as u64,
        };
        rest.extend_from_slice(&end_records(summary, self.force_zip64));
        self.give(rest)
    }
}
