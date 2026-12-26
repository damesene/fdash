//! Finds line feeds in bytes of a text.

use fdash_contracts::TextEncodingDto;

/// How a line feed is written. Bytes are looked at from a place in the file where a character may begin: an even one in
/// UTF-16.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum LineBreaks {
    /// UTF-8 and Windows-1252, where no other character has this byte.
    Byte,
    /// UTF-16, with these two bytes.
    Pair([u8; 2]),
}

impl LineBreaks {
    pub(super) const fn of(encoding: TextEncodingDto) -> Self {
        match encoding {
            TextEncodingDto::Utf8 | TextEncodingDto::Windows1252 => Self::Byte,
            TextEncodingDto::Utf16le => Self::Pair([b'\n', 0]),
            TextEncodingDto::Utf16be => Self::Pair([0, b'\n']),
        }
    }

    pub(super) fn count(self, bytes: &[u8]) -> usize {
        match self {
            Self::Byte => count(bytes, |byte| byte == b'\n'),
            Self::Pair(pair) => {
                let units = bytes.as_chunks::<2>().0;
                count(units, |unit| unit == pair)
            }
        }
    }

    /// Where each of them ends.
    pub(super) fn ends(self, bytes: &[u8]) -> impl DoubleEndedIterator<Item = usize> {
        let width = self.width();
        let is_break = move |unit: &[u8]| match self {
            Self::Byte => unit == b"\n",
            Self::Pair(pair) => unit == pair,
        };
        let units = bytes.chunks_exact(width).enumerate();
        units.filter_map(move |(at, unit)| is_break(unit).then_some((at + 1) * width))
    }

    /// Whether a file of `size` bytes that has `last` at its end ends with a line break.
    pub(super) fn is_at_end(self, last: &[u8], size: u64) -> bool {
        // An odd byte at the end of UTF-16 is a broken character.
        let is_whole = size.is_multiple_of(self.width() as u64);
        let unit = last.last_chunk::<2>();
        match self {
            Self::Byte => last.last() == Some(&b'\n'),
            Self::Pair(pair) => is_whole && unit == Some(&pair),
        }
    }

    /// The place of the character unit that holds `byte`.
    pub(super) const fn unit_at(self, byte: u64) -> u64 {
        byte - byte % self.width() as u64
    }

    const fn width(self) -> usize {
        match self {
            Self::Byte => 1,
            Self::Pair(_) => 2,
        }
    }
}

/// How many of the units match. Adds in bytes, as many as one can hold, which the compiler makes work on many at once.
fn count<T: Copy>(units: &[T], matches: impl Fn(T) -> bool) -> usize {
    let of = |units: &[T]| {
        units
            .iter()
            .map(|unit| u8::from(matches(*unit)))
            .sum::<u8>()
    };
    units.chunks(255).map(|units| usize::from(of(units))).sum()
}

#[cfg(test)]
mod tests {
    use super::LineBreaks;

    #[test]
    fn finds_line_feeds_and_nothing_that_looks_like_one() {
        let bytes = LineBreaks::Byte;
        assert_eq!(bytes.count(b"a\r\nb\n"), 2);
        assert_eq!(bytes.ends(b"a\r\nb\n").collect::<Vec<_>>(), [3, 5]);
        // U+0A00 and U+000A next to it, then half a character.
        let text = [0x00, 0x0a, 0x0a, 0x00, 0x0a];
        let little = LineBreaks::Pair([b'\n', 0]);
        assert_eq!(little.count(&text), 1);
        assert_eq!(little.ends(&text).collect::<Vec<_>>(), [4]);
        let big = LineBreaks::Pair([0, b'\n']);
        assert_eq!(big.ends(&text).collect::<Vec<_>>(), [2]);
    }

    #[test]
    fn knows_whether_the_last_line_ended() {
        assert!(LineBreaks::Byte.is_at_end(b"a\n", 2));
        assert!(!LineBreaks::Byte.is_at_end(b"", 0));
        let little = LineBreaks::Pair([b'\n', 0]);
        assert!(little.is_at_end(&[b'\n', 0], 4));
        assert!(!little.is_at_end(&[b'\n', 0], 5));
    }
}
