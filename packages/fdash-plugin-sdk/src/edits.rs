//! The edit of a file: what of it was read, and the new file before anything is written.

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;
use sha2::{Digest as _, Sha256};

use crate::types::{
    EditPiece, ErrorCode, ExpectedFile, FileContent, FilePart, PluginError, VfsPath,
};
use crate::{failure, files};

/// What a parser of a file format needs: the size, and any bytes.
pub trait FileReader {
    fn size(&self) -> u64;
    /// The bytes from `offset`, exactly `length` of them; an error when the file ends before.
    fn read(&self, offset: u64, length: u64) -> impl Future<Output = Result<Vec<u8>, PluginError>>;
}

/// A file that the call may read, with the size that `files::stat` told.
#[derive(Debug)]
pub struct HostFile {
    pub call: u32,
    pub path: VfsPath,
    pub size: u64,
}

impl FileReader for HostFile {
    fn size(&self) -> u64 {
        self.size
    }

    async fn read(&self, offset: u64, length: u64) -> Result<Vec<u8>, PluginError> {
        if length == 0 {
            return Ok(Vec::new());
        }
        let stream = files::read(self.call, self.path.clone(), Some(offset), Some(length)).await?;
        let bytes = stream.collect(length).await?;
        if bytes.len() as u64 == length {
            Ok(bytes)
        } else {
            Err(too_short())
        }
    }
}

/// Bytes in memory.
impl FileReader for [u8] {
    fn size(&self) -> u64 {
        self.len() as u64
    }

    async fn read(&self, offset: u64, length: u64) -> Result<Vec<u8>, PluginError> {
        let range = usize::try_from(offset)
            .ok()
            .zip(usize::try_from(length).ok())
            .and_then(|(offset, length)| Some(offset..offset.checked_add(length)?));
        let bytes = range.and_then(|range| self.get(range));
        bytes.map(<[u8]>::to_vec).ok_or_else(too_short)
    }
}

/// The file as its pieces make it, before anything is written. Read it with the parser that read the old file,
/// and return the plan only when it finds what it should.
#[derive(Debug)]
pub struct EditedFile<'a, R: ?Sized> {
    old: &'a R,
    places: Vec<Place<'a, R>>,
    size: u64,
}

#[derive(Debug)]
struct Place<'a, R: ?Sized> {
    start: u64,
    length: u64,
    bytes: PlaceBytes<'a, R>,
}

#[derive(Debug)]
enum PlaceBytes<'a, R: ?Sized> {
    Old { offset: u64 },
    New(Vec<u8>),
    Zeros,
    Other { file: &'a R, offset: u64 },
}

impl<'a, R: FileReader + ?Sized> EditedFile<'a, R> {
    /// `others`: the files of the `File` pieces, in their order.
    pub fn new(old: &'a R, pieces: &[EditPiece], others: &[&'a R]) -> Result<Self, PluginError> {
        let mut others = others.iter();
        let mut size: u64 = 0;
        let mut places = Vec::with_capacity(pieces.len());
        for piece in pieces {
            let (length, bytes) = match piece {
                EditPiece::Old(piece) => {
                    let offset = piece.offset;
                    (piece.length, PlaceBytes::Old { offset })
                }
                EditPiece::New(content) => {
                    let bytes = match content {
                        FileContent::Text(text) => text.as_bytes().to_vec(),
                        FileContent::Base64(text) => STANDARD.decode(text).map_err(|_| {
                            failure(ErrorCode::InvalidInput, "A `new` piece is no base64")
                        })?,
                    };
                    (bytes.len() as u64, PlaceBytes::New(bytes))
                }
                EditPiece::Zeros(piece) => (piece.length, PlaceBytes::Zeros),
                EditPiece::File(piece) => {
                    let Some(file) = others.next().copied() else {
                        let message = "A `file` piece has no reader";
                        return Err(failure(ErrorCode::InvalidInput, message));
                    };
                    let offset = piece.part.offset;
                    (piece.part.length, PlaceBytes::Other { file, offset })
                }
            };
            places.push(Place {
                start: size,
                length,
                bytes,
            });
            size = size.checked_add(length).ok_or_else(too_short)?;
        }
        Ok(Self { old, places, size })
    }
}

impl<R: FileReader + ?Sized> FileReader for EditedFile<'_, R> {
    fn size(&self) -> u64 {
        self.size
    }

    async fn read(&self, offset: u64, length: u64) -> Result<Vec<u8>, PluginError> {
        let end = offset.checked_add(length).filter(|end| *end <= self.size);
        let end = end.ok_or_else(too_short)?;
        let mut all = Vec::new();
        for place in &self.places {
            let from = offset.max(place.start);
            let to = end.min(place.start + place.length);
            if from >= to {
                continue;
            }
            let (from, count) = (from - place.start, to - from);
            match &place.bytes {
                PlaceBytes::Old { offset } => {
                    all.extend(self.old.read(offset + from, count).await?)
                }
                PlaceBytes::New(bytes) => all.extend(bytes.read(from, count).await?),
                PlaceBytes::Zeros => all.resize(all.len() + count as usize, 0),
                PlaceBytes::Other { file, offset } => {
                    all.extend(file.read(offset + from, count).await?);
                }
            }
        }
        Ok(all)
    }
}

/// A piece of new bytes.
pub fn new_piece(bytes: &[u8]) -> EditPiece {
    EditPiece::New(FileContent::Base64(STANDARD.encode(bytes)))
}

/// A part of a file with the digest of its bytes.
pub async fn file_part<R: FileReader + ?Sized>(
    file: &R,
    offset: u64,
    length: u64,
) -> Result<FilePart, PluginError> {
    let digest = Sha256::digest(file.read(offset, length).await?);
    let sha256 = digest.iter().map(|byte| format!("{byte:02x}")).collect();
    Ok(FilePart {
        offset,
        length,
        sha256,
    })
}

/// The file as the plugin saw it. `ranges`: offset and length of what it has read; every byte the edit drops must
/// lie in one.
pub async fn expected_file<R: FileReader + ?Sized>(
    file: &R,
    mtime_ms: i64,
    ranges: &[(u64, u64)],
) -> Result<ExpectedFile, PluginError> {
    let mut parts = Vec::with_capacity(ranges.len());
    for (offset, length) in ranges {
        parts.push(file_part(file, *offset, *length).await?);
    }
    Ok(ExpectedFile {
        size: file.size(),
        mtime_ms,
        parts,
    })
}

fn too_short() -> PluginError {
    let message = "The file ends before the bytes that were asked for";
    failure(ErrorCode::InvalidInput, message)
}

#[cfg(test)]
mod tests {
    use std::pin::pin;
    use std::task::{Context, Poll, Waker};

    use super::{EditedFile, FileReader as _, expected_file, file_part, new_piece};
    use crate::types::{EditPiece, OldPiece, OtherFilePiece, VfsPath, ZerosPiece};

    /// Nothing here waits.
    fn now<T>(future: impl Future<Output = T>) -> T {
        match pin!(future).poll(&mut Context::from_waker(Waker::noop())) {
            Poll::Ready(value) => value,
            Poll::Pending => panic!("it waits"),
        }
    }

    #[test]
    fn shows_the_new_file_in_any_range() {
        let (old, cover) = (b"old tag, music".as_slice(), b"xxCOVERyy".as_slice());
        let pieces = [
            new_piece(b"T:\xff"),
            EditPiece::File(OtherFilePiece {
                path: VfsPath {
                    root_id: "media".to_owned(),
                    mounts: Vec::new(),
                    segments: Vec::new(),
                },
                part: now(file_part(cover, 2, 5)).expect("a part"),
            }),
            EditPiece::Zeros(ZerosPiece { length: 2 }),
            EditPiece::Old(OldPiece {
                offset: 7,
                length: 7,
            }),
        ];
        let edited = EditedFile::new(old, &pieces, &[cover]).expect("a file");
        let wanted = b"T:\xffCOVER\0\0, music";
        assert_eq!(edited.size(), wanted.len() as u64);
        for from in 0..=wanted.len() {
            for to in from..=wanted.len() {
                let read = now(edited.read(from as u64, (to - from) as u64));
                assert_eq!(read.expect("bytes"), wanted.get(from..to).expect("a range"));
            }
        }
        assert!(now(edited.read(wanted.len() as u64, 1)).is_err());
        assert!(EditedFile::new(old, &pieces, &[]).is_err());
    }

    #[test]
    fn tells_what_was_read_by_its_digest() {
        let expected = now(expected_file(b"abcdef".as_slice(), 7, &[(0, 3)])).expect("a file");
        assert_eq!((expected.size, expected.mtime_ms), (6, 7));
        let digests: Vec<_> = expected.parts.iter().map(|part| &*part.sha256).collect();
        let abc = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
        assert_eq!(digests, [abc]);
    }
}
