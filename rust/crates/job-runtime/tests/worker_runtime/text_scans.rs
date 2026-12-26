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

/// The matches or counts a search reports, `place:number`, and the line breaks it counted meanwhile.
fn searched(content: &[u8], encoding: &str, scan: &str) -> (String, String) {
    let messages = scanned(content, encoding, scan, "");
    assert_eq!(result_of(&messages), ("succeeded", None));
    let (mut found, mut breaks) = (Vec::new(), Vec::new());
    for message in &messages {
        let of = |name| match field(message, &[name]) {
            Some(Json::List(items)) => items.as_slice(),
            _ => &[],
        };
        let items = |name, number| {
            let items = of(name).iter();
            items.map(move |item| {
                let value = |name| field(item, &[name]).unwrap().to_text();
                format!("{}:{}", value("byte"), value(number))
            })
        };
        found.extend(items("matches", "bytes"));
        found.extend(items("parts", "matches"));
        breaks.extend(of("breaks").iter().map(Json::to_text));
    }
    (found.join(" "), breaks.join(" "))
}

fn search(query: &str, within: (u64, u64), wanted: &str) -> String {
    let (from, to) = within;
    format!(
        r#"{{"type":"matches","query":"{query}","matchCase":false,"within":{{"from":{from},"to":{to}}},"wanted":{wanted}}}"#
    )
}

const FIRST: &str = r#"{"type":"first","limit":2}"#;
const LAST: &str = r#"{"type":"last","limit":2}"#;
const PARTS: &str = r#"{"type":"parts","partBytes":4}"#;

#[test]
fn finds_the_first_and_the_last_matches_and_counts_them_by_parts() {
    let content = b"ab\nAB ab\nxab\n";
    let find = |within, wanted| searched(content, "utf-8", &search("ab", within, wanted)).0;
    assert_eq!(find((0, 13), FIRST), "0:2 3:2");
    assert_eq!(find((1, 13), FIRST), "3:2 6:2");
    assert_eq!(find((0, 13), LAST), "10:2 6:2");
    assert_eq!(find((0, 10), LAST), "6:2 3:2");
    assert_eq!(find((4, 10), LAST), "6:2");
    assert_eq!(find((0, 13), PARTS), "0:2 4:1 8:1");
    assert_eq!(find((1, 3), FIRST), "");
}

#[test]
fn a_search_counts_the_line_breaks_of_the_steps_it_reads_whole() {
    let content = b"ab\nAB ab\nxab\n";
    let breaks = |within, wanted| searched(content, "utf-8", &search("ab", within, wanted)).1;
    assert_eq!(breaks((0, 13), PARTS), "1 0 1 1");
    // It begins with the step that holds the start of the line.
    assert_eq!(breaks((9, 13), PARTS), "1 1");
}

#[test]
fn a_search_from_any_place_finds_the_same_matches() {
    // "aa" does not overlap, counted from the start of the line.
    let content = b"x\naaaaa\n";
    let find = |within, wanted| searched(content, "utf-8", &search("aa", within, wanted)).0;
    assert_eq!(find((0, 8), FIRST), "2:2 4:2");
    assert_eq!(find((3, 8), FIRST), "4:2");
    assert_eq!(find((0, 5), LAST), "4:2 2:2");
}

#[test]
fn searches_utf_16_in_bytes_of_the_file() {
    let content = utf16("ž😀Ab\nab", u16::to_le_bytes);
    let find = |query, wanted| searched(&content, "utf-16le", &search(query, (0, 16), wanted)).0;
    assert_eq!(find("AB", FIRST), "6:4 12:4");
    assert_eq!(find("😀a", LAST), "2:6");
}

#[test]
fn searches_back_over_more_than_it_reads_at_once() {
    let line = "0123456789abcdefghijklmnopqrstuvwxyz needle\n";
    let content = line.repeat(60_000);
    let size = content.len() as u64;
    let wanted = r#"{"type":"last","limit":10000}"#;
    let find = searched(
        content.as_bytes(),
        "utf-8",
        &search("NEEDLE", (0, size), wanted),
    )
    .0;
    let expected: Vec<_> = (50_000..60_000)
        .rev()
        .map(|at| format!("{}:6", at * 44 + 37))
        .collect();
    assert_eq!(find, expected.join(" "));
}

#[test]
fn a_very_long_line_is_searched_too() {
    let content = format!("{}needle{}", "a".repeat(3_000_000), "b".repeat(2_000_000));
    let size = content.len() as u64;
    for wanted in [FIRST, LAST] {
        let find = searched(
            content.as_bytes(),
            "utf-8",
            &search("needle", (0, size), wanted),
        )
        .0;
        assert_eq!(find, "3000000:6");
        let find = searched(
            content.as_bytes(),
            "utf-8",
            &search("needle", (2_500_000, size), wanted),
        )
        .0;
        assert_eq!(find, "3000000:6");
    }
}
