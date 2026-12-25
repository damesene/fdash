//! `../format` for its tests in JavaScript (`tooling/rust-plugins/tests/zip/zip-parts.ts`). Things a test holds are
//! numbers, never freed: a test is short. It panics on a number it does not know.

mod parts;
mod types;

use fdash_plugin_parts::{Answer, Bytes, answer, answered, arguments, export_parts};
use serde_json::Value;

use types::{Candidates, Data, Segment, UnicodePath, ZipRecord};

export_parts!(run);

/// Calls the function a test names.
fn run(name: &str, given: Value) -> Answer {
    match name {
        "readIndex" => {
            let (reader, size, chunk): (u32, u64, Option<u64>) = arguments(given);
            answered(parts::read_index(reader, size, chunk))
        }
        "openEntry" => {
            let (reader, entry, offset, length, chunk): (
                u32,
                Data,
                Option<u64>,
                Option<u64>,
                Option<u64>,
            ) = arguments(given);
            Ok(answer(parts::open_entry(
                reader, entry, offset, length, chunk,
            )))
        }
        "next" => {
            let (entry,): (u32,) = arguments(given);
            answered(parts::next(entry).map(|bytes| bytes.map(Bytes)))
        }
        "treeNew" => {
            let (records,): (Vec<ZipRecord>,) = arguments(given);
            Ok(answer(parts::tree_new(records)))
        }
        "treeSkipped" => {
            let (tree,): (u32,) = arguments(given);
            Ok(answer(parts::tree_skipped(tree)))
        }
        "treeNode" => {
            let (tree, at): (u32, Vec<Segment>) = arguments(given);
            Ok(answer(parts::tree_node(tree, at)))
        }
        "treeChildren" => {
            let (tree, at): (u32, Vec<Segment>) = arguments(given);
            Ok(answer(parts::tree_children(tree, at)))
        }
        "writerNew" => {
            let (force_zip64,): (bool,) = arguments(given);
            Ok(answer(parts::writer_new(force_zip64)))
        }
        "writerWritten" => {
            let (writer,): (u32,) = arguments(given);
            Ok(answer(parts::writer_written(writer)))
        }
        "writerDirectory" => {
            let (writer, at, mtime_ms): (u32, Vec<Segment>, i64) = arguments(given);
            answered(parts::writer_directory(writer, at, mtime_ms).map(Bytes))
        }
        "writerBegin" => {
            let (writer, at, mtime_ms, size, store): (u32, Vec<Segment>, i64, u64, bool) =
                arguments(given);
            answered(parts::writer_begin(writer, at, mtime_ms, size, store).map(Bytes))
        }
        "writerData" => {
            let (writer, data): (u32, Bytes) = arguments(given);
            Ok(answer(Bytes(parts::writer_data(writer, data.0))))
        }
        "writerEnd" => {
            let (writer,): (u32,) = arguments(given);
            answered(parts::writer_end(writer).map(Bytes))
        }
        "writerFinish" => {
            let (writer,): (u32,) = arguments(given);
            Ok(answer(Bytes(parts::writer_finish(writer))))
        }
        "inflateNew" => Ok(answer(parts::inflate_new())),
        "inflatePut" => {
            let (inflate, data): (u32, Bytes) = arguments(given);
            parts::inflate_put(inflate, data.0);
            Ok(Value::Null)
        }
        "inflateStep" => {
            let (inflate,): (u32,) = arguments(given);
            answered(parts::inflate_step(inflate).map(|bytes| bytes.map(Bytes)))
        }
        "inflateEnd" => {
            let (inflate,): (u32,) = arguments(given);
            answered(parts::inflate_end(inflate))
        }
        "deflateNew" => Ok(answer(parts::deflate_new())),
        "deflatePush" => {
            let (deflate, data): (u32, Bytes) = arguments(given);
            Ok(answer(Bytes(parts::deflate_push(deflate, data.0))))
        }
        "deflateEnd" => {
            let (deflate,): (u32,) = arguments(given);
            Ok(answer(Bytes(parts::deflate_end(deflate))))
        }
        "crc32New" => Ok(answer(parts::crc32_new())),
        "crc32Update" => {
            let (crc, data): (u32, Bytes) = arguments(given);
            parts::crc32_update(crc, data.0);
            Ok(Value::Null)
        }
        "crc32Digest" => {
            let (crc,): (u32,) = arguments(given);
            Ok(answer(parts::crc32_digest(crc)))
        }
        "decodeCp437" => {
            let (data,): (Bytes,) = arguments(given);
            Ok(answer(parts::decode_cp437(data.0)))
        }
        "toSegment" => {
            let (data,): (Bytes,) = arguments(given);
            Ok(answer(parts::to_segment(data.0)))
        }
        "fromSegment" => {
            let (name,): (Segment,) = arguments(given);
            Ok(answer(parts::from_segment(name).map(Bytes)))
        }
        "decodeEntryName" => {
            let (raw, flags, unicode): (Bytes, u16, Option<UnicodePath>) = arguments(given);
            Ok(answer(parts::decode_entry_name(raw.0, flags, unicode)))
        }
        "encodeEntryName" => {
            let (at, is_directory): (Vec<Segment>, bool) = arguments(given);
            answered(parts::encode_entry_name(at, is_directory).map(Bytes))
        }
        "isPrecompressed" => {
            let (name,): (Segment,) = arguments(given);
            Ok(answer(parts::is_precompressed(name)))
        }
        "findExtraField" => {
            let (extra, id): (Bytes, u16) = arguments(given);
            Ok(answer(parts::find_extra_field(extra.0, id).map(Bytes)))
        }
        "applyZip64" => {
            let (extra, values): (Bytes, Candidates) = arguments(given);
            answered(parts::apply_zip64(extra.0, values))
        }
        "timestampMtimeMs" => {
            let (extra,): (Bytes,) = arguments(given);
            Ok(answer(parts::timestamp_mtime_ms(extra.0)))
        }
        "unicodePathField" => {
            let (extra,): (Bytes,) = arguments(given);
            Ok(answer(parts::unicode_path_field(extra.0)))
        }
        _ => unreachable!("no function {name}"),
    }
}
