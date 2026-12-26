//! Scans of text files in a worker (ADR-0051).

use std::fmt::Write as _;

use fdash_application::ports::BlockingVfs as _;
use fdash_application::testing::test_path;
use fdash_contracts::Json;
use sha2::{Digest as _, Sha256};

use super::supervisor::{Supervisor, field, text, type_of};
use super::{ROOTS, result_of, start_job};

/// A scan of `/media/a.log` as it is now; `more` are further fields of the job.
fn job(supervisor: &Supervisor, encoding: &str, scan: &str, more: &str) -> String {
    let entry = supervisor.media.stat(&test_path("/media/a.log")).unwrap();
    let identity = entry
        .identity
        .map_or_else(|| "null".to_owned(), |it| format!("{it:?}"));
    let (size, mtime) = (entry.size.unwrap(), entry.mtime_ms);
    format!(
        r#"{{"kind":"textScan","id":"s1","attempt":1,"file":{{"path":{{"rootId":"media","segments":["a.log"]}},"size":{size},"mtimeMs":{mtime},"identity":{identity}}},"encoding":"{encoding}","stepBytes":4,"scan":{scan},"roots":{ROOTS},"plugins":[]{more}}}"#
    )
}

fn supervisor_with(content: impl AsRef<[u8]>) -> Supervisor {
    let supervisor = Supervisor::new();
    supervisor
        .media
        .seed_file("/a.log", content.as_ref().to_vec());
    supervisor
}

/// What a scan of this file reports, without the message that the worker is ready.
fn scanned(content: impl AsRef<[u8]>, encoding: &str, scan: &str, more: &str) -> Vec<Json> {
    let supervisor = supervisor_with(content);
    let job = job(&supervisor, encoding, scan, more);
    supervisor.send(&start_job(&job));
    let (messages, _) = supervisor.end();
    messages.into_iter().skip(1).collect()
}

fn place(messages: &[Json]) -> String {
    assert_eq!(result_of(messages), ("succeeded", None));
    let place = messages.first().unwrap();
    assert_eq!(type_of(place), "textPlace");
    let value = |name| field(place, &[name]).map_or("-".to_owned(), Json::to_text);
    format!("{} {}", value("breaks"), value("byte"))
}

fn utf16(text: &str, to_bytes: fn(u16) -> [u8; 2]) -> Vec<u8> {
    text.encode_utf16().flat_map(to_bytes).collect()
}

fn digest(bytes: &str) -> String {
    let mut text = String::new();
    for byte in Sha256::digest(bytes) {
        write!(text, "{byte:02x}").unwrap();
    }
    text
}

const ALL: &str = r#"{"type":"count","steps":[{"from":0,"to":9}]}"#;

#[test]
fn counts_the_line_breaks_of_every_step() {
    let messages = scanned("a\n\nb\r\ncd\ne", "utf-8", ALL, "");
    assert_eq!(result_of(&messages), ("succeeded", None));
    let steps = messages.first().unwrap();
    let value = |name| field(steps, &[name]).unwrap().to_text();
    let values = ["first", "breaks", "end", "open"].map(value);
    assert_eq!(values, ["0", "[2,1,1]", "10", "true"]);
    let expected = digest("a\n\nb\r\ncd\ne");
    assert_eq!(text(steps, &["digest"]), Some(expected.as_str()));
}

#[test]
fn a_file_that_ends_with_a_line_break_has_no_open_line() {
    for (content, open) in [("ab\n", "false"), ("abcd\nb", "true")] {
        let messages = scanned(content, "utf-8", ALL, "");
        let steps = messages.first().unwrap();
        assert_eq!(field(steps, &["open"]).unwrap().to_text(), open);
    }
}

#[test]
fn counts_code_units_of_utf_16_and_not_their_halves() {
    // U+0A0A and U+0A00 hold the byte of a line break without being one.
    let content = "a\n\u{a0a}\u{a00}\nb";
    for (encoding, to_bytes) in [
        ("utf-16le", u16::to_le_bytes as fn(u16) -> [u8; 2]),
        ("utf-16be", u16::to_be_bytes),
    ] {
        let messages = scanned(utf16(content, to_bytes), encoding, ALL, "");
        let breaks = field(messages.first().unwrap(), &["breaks"]);
        assert_eq!(breaks.unwrap().to_text(), "[1,0,1]");
        let second = r#"{"type":"break","within":{"from":0,"to":12},"nth":2}"#;
        let messages = scanned(utf16(content, to_bytes), encoding, second, "");
        assert_eq!(place(&messages), "2 10");
    }
}

#[test]
fn finds_a_line_break_by_its_number() {
    for (nth, expected) in [(1, "1 3"), (2, "2 6"), (3, "3 -")] {
        let scan = format!(r#"{{"type":"break","within":{{"from":1,"to":8}},"nth":{nth}}}"#);
        assert_eq!(
            place(&scanned("ab\ncd\nef\n", "utf-8", &scan, "")),
            expected
        );
    }
}

#[test]
fn finds_where_the_line_of_a_place_starts() {
    let scan = |from, to, before| {
        format!(r#"{{"type":"lineStart","within":{{"from":{from},"to":{to}}}{before}}}"#)
    };
    let before = r#","before":{"from":0,"to":4}"#;
    let content = "ab\ncd\nefgh";
    for (scan, expected) in [
        (scan(4, 8, ""), "1 6"),
        (scan(4, 5, before), "0 3"),
        (scan(4, 5, ""), "0 -"),
    ] {
        assert_eq!(place(&scanned(content, "utf-8", &scan, "")), expected);
    }
}

#[test]
fn says_when_a_file_has_another_beginning_than_when_it_was_counted() {
    let tail = |digest| format!(r#","tail":{{"end":4,"digest":"{digest}"}}"#);
    let more = tail(digest("abc\n"));
    let messages = scanned("abc\ndef", "utf-8", ALL, &more);
    assert_eq!(result_of(&messages), ("succeeded", None));
    let more = tail(digest("abcd"));
    let messages = scanned("abc\ndef", "utf-8", ALL, &more);
    assert_eq!(result_of(&messages), ("failed", Some("CONFLICT")));
    let reason = text(&messages[0], &["error", "details", "reason"]);
    assert_eq!(reason, Some("otherBeginning"));
}

#[test]
fn says_when_the_file_is_not_the_one_it_was_asked_about() {
    let supervisor = supervisor_with("abc\ndef");
    let job = job(&supervisor, "utf-8", ALL, "");
    supervisor.media.edit_file("/a.log", "abc");
    supervisor.send(&start_job(&job));
    let (messages, _) = supervisor.end();
    assert_eq!(result_of(&messages), ("failed", Some("CONFLICT")));
    let reason = text(&messages[1], &["error", "details", "reason"]);
    assert_eq!(reason, Some("sourceChanged"));
}
