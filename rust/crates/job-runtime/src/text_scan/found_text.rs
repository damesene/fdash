//! Finds a plain text in the bytes of a file, read from one place on.

use std::ops::ControlFlow;

use fdash_contracts::TextEncodingDto;
use memchr::memmem;

use super::decoded_text::DecodedText;
use super::folded_text::FoldedText;

/// The longest match in UTF-8: every character of the query as long as one can be.
const MAX_CHAR_BYTES: usize = 4;

/// What a file is searched for: a text of one line.
#[derive(Debug, Clone)]
pub(super) struct Query {
    /// Without its case unless that has to match. It takes a time that grows with the text only, whatever the two are.
    finder: memmem::Finder<'static>,
    match_case: bool,
    longest: usize,
}

impl Query {
    /// Case is ignored by the simple case folding of Unicode unless `match_case`.
    pub(super) fn new(text: &str, match_case: bool) -> Self {
        let finder = if match_case {
            memmem::Finder::new(text).into_owned()
        } else {
            memmem::Finder::new(FoldedText::of(text.as_bytes()).as_utf8()).into_owned()
        };
        let longest = text.chars().count() * MAX_CHAR_BYTES;
        Self {
            finder,
            match_case,
            longest,
        }
    }

    /// The most bytes a match can have, in any encoding.
    pub(super) const fn longest(&self) -> usize {
        self.longest
    }
}

/// A match in bytes of the file.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct Match {
    pub(super) byte: u64,
    pub(super) bytes: u64,
}

/// Takes the bytes of a file in order and hands on the matches that do not overlap, in order.
#[derive(Debug)]
pub(super) struct Finder<'a> {
    query: &'a Query,
    /// What was read and not searched to its end yet.
    text: DecodedText,
    /// Without its case; empty when that has to match.
    folded: FoldedText,
}

impl<'a> Finder<'a> {
    /// `byte` is where the first bytes come from, the beginning of a character.
    pub(super) fn new(query: &'a Query, encoding: TextEncodingDto, byte: u64) -> Self {
        let text = DecodedText::new(encoding, byte);
        Self {
            query,
            text,
            folded: FoldedText::default(),
        }
    }

    /// The matches that are sure with these bytes, until `found` breaks.
    pub(super) fn take(
        &mut self,
        bytes: &[u8],
        found: &mut dyn FnMut(Match) -> ControlFlow<()>,
    ) -> ControlFlow<()> {
        self.text.push(bytes);
        self.search(false, found)
    }

    /// Those at the end, after the last bytes.
    pub(super) fn finish(
        &mut self,
        found: &mut dyn FnMut(Match) -> ControlFlow<()>,
    ) -> ControlFlow<()> {
        self.search(true, found)
    }

    fn search(
        &mut self,
        is_end: bool,
        found: &mut dyn FnMut(Match) -> ControlFlow<()>,
    ) -> ControlFlow<()> {
        let text = self.text.as_utf8();
        // A match that begins behind this may be another one, or none, with what follows.
        let sure = if is_end {
            text.len()
        } else {
            (text.len() + 1).saturating_sub(self.query.longest())
        };
        let searched = if self.query.match_case {
            text
        } else {
            self.folded.set(text);
            self.folded.as_utf8()
        };
        let mut origins = self.folded.origins();
        let length = self.query.finder.needle().len();
        let mut place = self.text.start();
        let mut done = 0;
        for found_at in self.query.finder.find_iter(searched) {
            let start = origins.of(found_at);
            if start >= sure {
                break;
            }
            place = self.text.place_of(start, place);
            done = origins.of(found_at + length);
            let end = self.text.place_of(done, place);
            let (byte, bytes) = (place.byte, end.byte - place.byte);
            place = end;
            found(Match { byte, bytes })?;
        }
        self.text.drop_until(done.max(sure), place);
        ControlFlow::Continue(())
    }
}

#[cfg(test)]
mod tests {
    use std::ops::ControlFlow;

    use fdash_contracts::TextEncodingDto as Encoding;
    use proptest::prelude::*;

    use super::{Finder, Match, Query};

    fn find_in(
        chunks: &[&[u8]],
        encoding: Encoding,
        text: &str,
        match_case: bool,
    ) -> Vec<(u64, u64)> {
        let query = Query::new(text, match_case);
        let mut finder = Finder::new(&query, encoding, 100);
        let mut all = Vec::new();
        let mut found = |Match { byte, bytes }: Match| {
            all.push((byte, bytes));
            ControlFlow::Continue(())
        };
        for chunk in chunks {
            let _all = finder.take(chunk, &mut found);
        }
        let _all = finder.finish(&mut found);
        all
    }

    fn encoded(text: &str, encoding: Encoding) -> Vec<u8> {
        let units = text.encode_utf16();
        match encoding {
            Encoding::Utf8 => text.as_bytes().to_vec(),
            Encoding::Windows1252 => text
                .chars()
                .map(|char| u8::try_from(char).unwrap())
                .collect(),
            Encoding::Utf16le => units.flat_map(u16::to_le_bytes).collect(),
            Encoding::Utf16be => units.flat_map(u16::to_be_bytes).collect(),
        }
    }

    #[test]
    fn ignores_case_unless_told_to_match_it() {
        let text = "Žluť žLUŤ KŮŇ".as_bytes();
        assert_eq!(
            find_in(&[text], Encoding::Utf8, "žluť", false),
            [(100, 6), (107, 6)]
        );
        assert_eq!(find_in(&[text], Encoding::Utf8, "žLUŤ", true), [(107, 6)]);
    }

    #[test]
    fn a_query_is_plain_text() {
        assert_eq!(
            find_in(&[b"a.c abc"], Encoding::Utf8, "a.c", false),
            [(100, 3)]
        );
        assert_eq!(
            find_in(&[b"a c a\tc"], Encoding::Utf8, "a c", false),
            [(100, 3)]
        );
    }

    #[test]
    fn matches_do_not_overlap() {
        assert_eq!(
            find_in(&[b"aa", b"a", b"aa"], Encoding::Utf8, "aa", true),
            [(100, 2), (102, 2)]
        );
    }

    #[test]
    fn a_letter_may_be_longer_in_another_case() {
        // The Kelvin sign has three bytes and folds to k.
        assert_eq!(
            find_in(&["\u{212a}k".as_bytes()], Encoding::Utf8, "kk", false),
            [(100, 4)]
        );
    }

    #[test]
    fn lengths_are_those_of_the_file() {
        // ẞ has three bytes and ß two, in UTF-16 one unit each.
        let text = "STRAẞE Straße \u{212a}\u{212a}";
        let utf8 = find_in(&[text.as_bytes()], Encoding::Utf8, "straße", false);
        assert_eq!(utf8, [(100, 8), (109, 7)]);
        let utf16 = encoded(text, Encoding::Utf16le);
        let kelvin = find_in(&[&utf16], Encoding::Utf16le, "kk", false);
        assert_eq!(kelvin, [(128, 4)]);
    }

    #[test]
    fn broken_characters_match_nothing_and_hide_nothing() {
        assert_eq!(
            find_in(&[b"\xff\xfeab\xc5"], Encoding::Utf8, "ab", false),
            [(102, 2)]
        );
        // Half of a pair, then "ab".
        let broken = [0x00, 0xd8, b'a', 0, b'b', 0, 0x00];
        assert_eq!(
            find_in(&[&broken], Encoding::Utf16le, "ab", false),
            [(102, 4)]
        );
    }

    #[test]
    fn windows_1252_has_letters_of_its_own() {
        assert_eq!(
            find_in(&[b"5 \x80 \x8a"], Encoding::Windows1252, "€ š", false),
            [(102, 3)]
        );
    }

    #[test]
    fn stops_when_told_to() {
        let query = Query::new("a", true);
        let mut finder = Finder::new(&query, Encoding::Utf8, 0);
        let mut count = 0;
        let stopped = finder.take(b"aaaaaaaaaa", &mut |_| {
            count += 1;
            if count == 2 {
                ControlFlow::Break(())
            } else {
                ControlFlow::Continue(())
            }
        });
        assert_eq!((stopped, count), (ControlFlow::Break(()), 2));
    }

    /// Letters of one, two, three and four bytes, those of Windows-1252 first.
    const LETTERS: [char; 8] = ['a', 'A', 'é', '\n', 'b', 'ž', '€', '😀'];

    fn text(letters: usize, length: std::ops::Range<usize>) -> impl Strategy<Value = String> {
        proptest::collection::vec(0..letters, length)
            .prop_map(|all| all.into_iter().map(|at| LETTERS[at]).collect())
    }

    proptest! {
        /// Whatever the reads are, the answer is that of a plain search of the whole text.
        #[test]
        fn finds_the_same_ignoring_case_whatever_the_reads_are(
            text in "[aAsSſk\u{212a}ßẞσΣς😀\n]{0,40}",
            wanted in "[aAsSſk\u{212a}ßẞσΣς]{1,3}",
            size in 1_usize..9,
        ) {
            // Each case by hand, one letter for all of them.
            let folded = |text: &str| -> Vec<char> {
                let one = |char| match char { 'A' => 'a', 'S' | 'ſ' => 's', '\u{212a}' => 'k', 'ẞ' => 'ß', 'Σ' | 'ς' => 'σ', _ => char };
                text.chars().map(one).collect()
            };
            let (all, query) = (folded(&text), folded(&wanted));
            for encoding in [Encoding::Utf8, Encoding::Utf16le] {
                let bytes = encoded(&text, encoding);
                let chunks: Vec<_> = bytes.chunks(size).collect();
                let at = |char: usize| 100 + encoded(&text.chars().take(char).collect::<String>(), encoding).len() as u64;
                let mut expected = Vec::new();
                let mut from = 0;
                while from + query.len() <= all.len() {
                    if all[from..].starts_with(&query) {
                        expected.push((at(from), at(from + query.len()) - at(from)));
                        from += query.len();
                    } else {
                        from += 1;
                    }
                }
                prop_assert_eq!(find_in(&chunks, encoding, &wanted, false), expected);
            }
        }

        #[test]
        fn finds_the_same_as_a_plain_search(
            wide in text(8, 0..60),
            narrow in text(3, 0..60),
            wanted in text(8, 1..4),
            size in 1_usize..9,
        ) {
            for encoding in [Encoding::Utf8, Encoding::Windows1252, Encoding::Utf16le, Encoding::Utf16be] {
                let text = if encoding == Encoding::Windows1252 { &narrow } else { &wide };
                let wanted = wanted.replace('\n', "a");
                let bytes = encoded(text, encoding);
                let chunks: Vec<_> = bytes.chunks(size).collect();
                let at = |end: usize| 100 + encoded(text.split_at(end).0, encoding).len() as u64;
                let expected: Vec<_> = text
                    .match_indices(&wanted)
                    .map(|(start, it)| (at(start), at(start + it.len()) - at(start)))
                    .collect();
                prop_assert_eq!(find_in(&chunks, encoding, &wanted, true), expected);
            }
        }
    }
}
