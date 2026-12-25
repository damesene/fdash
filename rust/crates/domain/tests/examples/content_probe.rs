//! How the first bytes of a file decide its type.

use fdash_domain::{
    ContentCandidate, ContentRule, ContentTest, MagicBytes, hex_bytes, looks_like_text,
    probe_content,
};

/// An MPEG transport stream starts every 188-byte packet with the sync byte 0x47.
fn transport_stream() -> Vec<u8> {
    let mut packet = [0xff; 188];
    packet[0] = 0x47;
    packet[5] = 0;
    packet.repeat(4)
}

fn magic(
    id: &'static str,
    priority: i64,
    hex: &str,
    offsets: &[usize],
) -> ContentCandidate<&'static str> {
    let bytes = hex_bytes(hex).expect("hexadecimal digits");
    let part = |offset: &usize| MagicBytes {
        offset: *offset,
        bytes: bytes.clone(),
    };
    let test = ContentTest::Magic(offsets.iter().map(part).collect());
    ContentCandidate {
        id,
        rules: vec![ContentRule { priority, test }],
    }
}

fn candidates() -> [ContentCandidate<&'static str>; 2] {
    let text = ContentRule {
        priority: 10,
        test: ContentTest::Text,
    };
    [
        magic("video", 60, "47", &[0, 188, 376]),
        ContentCandidate {
            id: "text",
            rules: vec![text],
        },
    ]
}

#[test]
fn accepts_utf8_and_single_byte_text_with_line_breaks_tabs_and_escapes() {
    assert!(looks_like_text(
        b"export const a = 1;\n\tconst b = 'e';\r\n\x1b[0m"
    ));
    assert!(looks_like_text(b"caf\xe9\n"));
    assert!(looks_like_text(b""));
}

#[test]
fn refuses_a_nul_byte_and_more_than_a_few_control_characters() {
    assert!(!looks_like_text(b"a\0b"));
    let noisy: Vec<u8> = (0..400)
        .map(|index| if index % 40 == 0 { 0x01 } else { b'a' })
        .collect();
    assert!(!looks_like_text(&noisy));
}

#[test]
fn tells_a_typescript_file_from_an_mpeg_transport_stream() {
    let candidates = candidates();
    let script = b"import { a } from './a.ts';\n";
    assert_eq!(probe_content(script, &candidates), Some(&"text"));
    assert_eq!(
        probe_content(&transport_stream(), &candidates),
        Some(&"video")
    );
}

#[test]
fn answers_nothing_when_no_rule_matches() {
    assert_eq!(probe_content(&[1, 0, 2, 0], &candidates()), None);
}

#[test]
fn decides_overlapping_rules_by_priority_then_by_the_longer_match_then_by_order() {
    let head = hex_bytes("89504e470d0a1a0a").expect("hexadecimal digits");
    let rule = |id, priority, hex| magic(id, priority, hex, &[0]);
    for (candidates, expected) in [
        (
            [
                rule("short-high", 70, "89"),
                rule("long-low", 50, "89504e47"),
            ],
            "short-high",
        ),
        (
            [rule("short", 50, "89"), rule("long", 50, "89504e47")],
            "long",
        ),
        (
            [rule("first", 50, "8950"), rule("second", 50, "8950")],
            "first",
        ),
    ] {
        assert_eq!(probe_content(&head, &candidates), Some(&expected));
    }
}

#[test]
fn never_matches_magic_beyond_the_bytes_read() {
    let [video, _] = candidates();
    assert_eq!(probe_content(&[0x47], &[video]), None);
}
