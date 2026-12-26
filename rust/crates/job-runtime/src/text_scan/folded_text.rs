//! Text without its case, to be searched for a text that was folded in the same way.

use std::sync::LazyLock;

/// How much is looked at together for being ASCII.
const ASCII_RUN: usize = 32;

/// The letter that stands for `char` in every case it has: the simple case folding of Unicode, by which one character
/// stays one. So `ß` is `ẞ` but not `ss`, the three sigmas are one letter, and `İ` and `ı` are only themselves in every
/// language, never an `i`.
fn fold(char: char) -> char {
    match char {
        // Its capital is the I that belongs to i.
        'ı' => char,
        // Two characters for one letter, whose capitals are several characters.
        '\u{1fd3}' => '\u{390}',
        '\u{1fe3}' => '\u{3b0}',
        '\u{fb05}' => '\u{fb06}',
        // By way of the capital, as letters with the same one belong together: `ς` and `σ`, `ſ` and `s`.
        _ => {
            let upper = single(char.to_uppercase()).unwrap_or(char);
            single(upper.to_lowercase()).unwrap_or(upper)
        }
    }
}

fn single(mut chars: impl Iterator<Item = char>) -> Option<char> {
    let first = chars.next();
    chars.next().is_none().then_some(first).flatten()
}

/// `fold` of the characters of up to three bytes, which nearly all text has; made at the first letter beyond ASCII.
static FOLDED: LazyLock<Vec<char>> = LazyLock::new(|| {
    let all = 0..=u32::from(u16::MAX);
    // No character has the numbers of halves of pairs.
    all.map(|code| char::from_u32(code).map_or('\0', fold))
        .collect()
});

/// Bytes of UTF-8 without their case, and where each came from.
#[derive(Debug, Default)]
pub(super) struct FoldedText {
    utf8: Vec<u8>,
    /// Behind each letter that has another length now: that place here, and in the text it was made of.
    moved: Vec<(usize, usize)>,
}

impl FoldedText {
    pub(super) fn of(text: &[u8]) -> Self {
        let mut folded = Self::default();
        folded.set(text);
        folded
    }

    /// Takes another text. Invalid bytes stay as they are.
    pub(super) fn set(&mut self, text: &[u8]) {
        self.utf8.clear();
        self.moved.clear();
        self.utf8.extend_from_slice(text);
        self.utf8.make_ascii_lowercase();
        if text.is_ascii() || fold_in_place(&mut self.utf8).is_some() {
            return;
        }
        self.utf8.clear();
        let mut from = 0;
        for chunk in text.utf8_chunks() {
            self.push(chunk.valid(), from);
            self.utf8.extend_from_slice(chunk.invalid());
            from += chunk.valid().len() + chunk.invalid().len();
        }
    }

    pub(super) fn as_utf8(&self) -> &[u8] {
        &self.utf8
    }

    /// Where these places, in order, were in the text it was made of.
    pub(super) fn origins(&self) -> Origins<'_> {
        Origins {
            moved: &self.moved,
            last: (0, 0),
        }
    }

    /// `from` is where `text` begins in all of it.
    fn push(&mut self, text: &str, from: usize) {
        let mut rest = text;
        while !rest.is_empty() {
            let (ascii, more) = rest.split_at(ascii_length(rest.as_bytes()));
            let begin = self.utf8.len();
            self.utf8.extend_from_slice(ascii.as_bytes());
            if let Some(added) = self.utf8.get_mut(begin..) {
                added.make_ascii_lowercase();
            }
            rest = more;
            // Until there may be a run of ASCII again.
            while let Some(char) = rest.chars().next().filter(|char| !char.is_ascii()) {
                let folded = usize::try_from(u32::from(char))
                    .ok()
                    .and_then(|code| FOLDED.get(code).copied())
                    .unwrap_or_else(|| fold(char));
                self.utf8
                    .extend_from_slice(folded.encode_utf8(&mut [0; 4]).as_bytes());
                rest = rest.get(char.len_utf8()..).unwrap_or_default();
                if folded.len_utf8() != char.len_utf8() {
                    let origin = from + text.len() - rest.len();
                    self.moved.push((self.utf8.len(), origin));
                }
            }
        }
    }
}

/// Folds the letters beyond ASCII where they are, several times as fast as one after another into a new text. `None` when
/// one gets another length or bytes are invalid, with some of the letters done. A character cut off at either end stays.
fn fold_in_place(utf8: &mut [u8]) -> Option<()> {
    let table = FOLDED.as_slice();
    let mut bytes = utf8.iter_mut();
    while let Some(first) = bytes.next() {
        let (more, least) = match *first {
            // ASCII, or the rest of a character that began before.
            ..0xc0 => continue,
            0xc2..0xe0 => (1, 0x80),
            0xe0..0xf0 => (2, 0x800),
            0xf0..0xf5 => (3, 0x1_0000),
            _ => return None,
        };
        let rest = bytes.as_slice();
        if rest.len() < more {
            return rest.iter().all(|byte| byte & 0xc0 == 0x80).then_some(());
        }
        // The first byte has as many bits fewer as there are bytes.
        let mut code = u32::from(*first) & (0x3f >> more);
        let mut places = [Some(first), None, None, None];
        for place in places.iter_mut().skip(1).take(more) {
            let byte = bytes.next()?;
            if *byte & 0xc0 != 0x80 {
                return None;
            }
            code = code << 6 | u32::from(*byte & 0x3f);
            *place = Some(byte);
        }
        if code < least {
            return None;
        }
        let char = char::from_u32(code)?;
        let known = usize::try_from(code).ok().and_then(|code| table.get(code));
        let folded = known.copied().unwrap_or_else(|| fold(char));
        if folded == char {
            continue;
        }
        if folded.len_utf8() != more + 1 {
            return None;
        }
        let mut encoded = [0; 4];
        folded.encode_utf8(&mut encoded);
        for (place, byte) in places.into_iter().flatten().zip(encoded) {
            *place = byte;
        }
    }
    Some(())
}

/// How many bytes at the beginning are ASCII.
fn ascii_length(bytes: &[u8]) -> usize {
    let (runs, _) = bytes.as_chunks::<ASCII_RUN>();
    let whole = runs.iter().take_while(|run| run.is_ascii()).count() * ASCII_RUN;
    let rest = bytes.get(whole..).unwrap_or_default();
    whole + rest.iter().take_while(|byte| byte.is_ascii()).count()
}

#[derive(Debug)]
pub(super) struct Origins<'a> {
    moved: &'a [(usize, usize)],
    last: (usize, usize),
}

impl Origins<'_> {
    /// The origin of a place that is not before the one asked for last.
    pub(super) fn of(&mut self, place: usize) -> usize {
        while let Some((next, rest)) = self.moved.split_first()
            && next.0 <= place
        {
            self.last = *next;
            self.moved = rest;
        }
        self.last.1 + place.saturating_sub(self.last.0)
    }
}

#[cfg(test)]
mod tests {
    use proptest::prelude::*;

    use super::{FoldedText, fold};

    fn is_same(one: &str, other: &str) -> bool {
        FoldedText::of(one.as_bytes()).as_utf8() == FoldedText::of(other.as_bytes()).as_utf8()
    }

    #[test]
    fn a_letter_is_the_same_in_every_case() {
        for (one, other) in [
            ("PŘÍLIŠ ŽLUŤOUČKÝ KŮŇ", "příliš žluťoučký kůň"),
            ("ÄÖÜ STRAẞE", "äöü straße"),
            ("ΟΔΥΣΣΕΥΣ", "οδυσσευς"),
            ("ΟΔΥΣΣΕΥΣ", "οδυσσευσ"),
            ("ĞÜŞÇÖ", "ğüşçö"),
            ("ЩУКА", "щука"),
            ("ΐ", "\u{1fd3}"),
            // Long s, the Kelvin and the Angstrom sign, the micro sign.
            ("ſ\u{212a}\u{212b}µ", "skåμ"),
            ("Ǆ", "ǅ"),
            ("𐐀", "𐐨"),
        ] {
            assert!(is_same(one, other), "{one} {other}");
        }
    }

    #[test]
    fn one_character_stays_one_and_no_language_has_a_rule_of_its_own() {
        for (one, other) in [
            ("ß", "ss"),
            ("İ", "i"),
            ("İ", "I"),
            ("ı", "i"),
            ("ı", "I"),
            ("é", "e"),
            ("ř", "r"),
            ("ŉ", "ʼn"),
        ] {
            assert!(!is_same(one, other), "{one} {other}");
        }
    }

    #[test]
    fn folding_twice_changes_nothing_more() {
        for char in '\0'..=char::MAX {
            assert_eq!(fold(fold(char)), fold(char), "{char}");
        }
    }

    #[test]
    fn origins_count_on_over_letters_of_another_length() {
        // The Kelvin sign has three bytes and becomes one, Ⱥ has two and becomes three.
        let folded = FoldedText::of("a\u{212a}bȺc".as_bytes());
        assert_eq!(folded.as_utf8(), "akbⱥc".as_bytes());
        let mut origins = folded.origins();
        let places = [0, 1, 2, 3, 6, 7].map(|place| origins.of(place));
        assert_eq!(places, [0, 1, 4, 5, 7, 8]);
    }

    /// The other way of folding, which takes everything.
    fn one_by_one(text: &[u8]) -> Vec<u8> {
        let mut folded = FoldedText::default();
        let mut from = 0;
        for chunk in text.utf8_chunks() {
            folded.push(chunk.valid(), from);
            folded.utf8.extend_from_slice(chunk.invalid());
            from += chunk.valid().len() + chunk.invalid().len();
        }
        folded.utf8
    }

    proptest! {
        /// Cut anywhere and with bytes that are no text, both ways of folding give the same.
        #[test]
        fn folds_in_place_as_one_by_one(
            text in "[a-zA-ZŘřŽžßΣςσЩ€ꙀꙁⰀ𐐀😀]{0,40}",
            broken in proptest::collection::vec((0_usize..80, any::<u8>()), 0..3),
            cut in 0_usize..4,
        ) {
            let mut bytes = text.into_bytes();
            for (at, byte) in broken {
                if let Some(place) = bytes.get_mut(at) {
                    *place = byte;
                }
            }
            let bytes = bytes.get(cut..).unwrap_or_default();
            let bytes = bytes.get(..bytes.len().saturating_sub(cut)).unwrap_or_default();
            let folded = FoldedText::of(bytes);
            prop_assert_eq!(folded.as_utf8(), one_by_one(bytes));
        }

        /// Runs of ASCII are taken together; the answer is that of each character alone, with every place known.
        #[test]
        fn is_what_each_character_folds_to(text in "[a-zA-Z0-9 ]{0,70}[\u{212a}ȺřŘßΣς€😀]{0,3}[A-Z]{0,40}(.|\u{212a}){0,9}") {
            let folded = FoldedText::of(text.as_bytes());
            let expected: String = text.chars().map(fold).collect();
            prop_assert_eq!(folded.as_utf8(), expected.as_bytes());
            let mut origins = folded.origins();
            let mut place = 0;
            for (origin, char) in text.char_indices() {
                prop_assert_eq!(origins.of(place), origin);
                place += fold(char).len_utf8();
            }
        }
    }
}
