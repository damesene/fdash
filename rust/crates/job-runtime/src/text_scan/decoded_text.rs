//! Bytes of a text file as UTF-8, with the places they come from.

use fdash_contracts::TextEncodingDto;

/// Where a place in the decoded text lies in the file.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct Place {
    text: usize,
    pub(super) byte: u64,
}

/// A part of a file. UTF-8 stays as it is, the invalid bytes too. A half of a pair in UTF-16 becomes a line feed, which no
/// query has.
#[derive(Debug)]
pub(super) struct DecodedText {
    encoding: TextEncodingDto,
    utf8: Vec<u8>,
    /// Where `utf8` begins in the file.
    byte: u64,
    /// The bytes of a character that has not come whole.
    rest: Vec<u8>,
}

impl DecodedText {
    pub(super) const fn new(encoding: TextEncodingDto, byte: u64) -> Self {
        Self {
            encoding,
            utf8: Vec::new(),
            byte,
            rest: Vec::new(),
        }
    }

    pub(super) fn push(&mut self, bytes: &[u8]) {
        match self.encoding {
            TextEncodingDto::Utf8 => self.utf8.extend_from_slice(bytes),
            TextEncodingDto::Windows1252 => {
                self.utf8.reserve(bytes.len());
                for byte in bytes {
                    push_char(&mut self.utf8, windows_1252(*byte));
                }
            }
            TextEncodingDto::Utf16le => self.push_utf16(bytes, u16::from_le_bytes),
            TextEncodingDto::Utf16be => self.push_utf16(bytes, u16::from_be_bytes),
        }
    }

    pub(super) fn as_utf8(&self) -> &[u8] {
        &self.utf8
    }

    pub(super) const fn start(&self) -> Place {
        Place {
            text: 0,
            byte: self.byte,
        }
    }

    /// The place of `text`, which begins a character, counted on from a place before it.
    pub(super) fn place_of(&self, text: usize, from: Place) -> Place {
        let between = self.utf8.get(from.text..text).unwrap_or_default();
        let bytes = match self.encoding {
            TextEncodingDto::Utf8 => between.len(),
            TextEncodingDto::Windows1252 => count(between, starts_char),
            // One of four bytes is a pair.
            TextEncodingDto::Utf16le | TextEncodingDto::Utf16be => {
                2 * (count(between, starts_char) + count(between, |byte| byte >= 0xf0))
            }
        };
        Place {
            text,
            byte: from.byte + bytes as u64,
        }
    }

    /// Lets go what lies before `text`, or before the character it is in; `from` is a place before it.
    pub(super) fn drop_until(&mut self, text: usize, from: Place) {
        let mut text = text.min(self.utf8.len());
        if self.encoding != TextEncodingDto::Utf8 {
            while text > from.text && self.utf8.get(text).is_some_and(|byte| !starts_char(*byte)) {
                text -= 1;
            }
        }
        self.byte = self.place_of(text, from).byte;
        self.utf8.drain(..text);
    }

    fn push_utf16(&mut self, bytes: &[u8], unit: fn([u8; 2]) -> u16) {
        let mut all = std::mem::take(&mut self.rest);
        all.extend_from_slice(bytes);
        let (units, odd) = all.as_chunks::<2>();
        let mut whole = units;
        // The first half of a pair at the end waits for the second one.
        if let Some((last, before)) = units.split_last()
            && (0xd800..0xdc00).contains(&unit(*last))
        {
            whole = before;
            self.rest.extend_from_slice(last);
        }
        self.rest.extend_from_slice(odd);
        self.utf8.reserve(whole.len());
        for char in char::decode_utf16(whole.iter().map(|it| unit(*it))) {
            push_char(&mut self.utf8, char.unwrap_or('\n'));
        }
    }
}

const fn starts_char(byte: u8) -> bool {
    byte & 0xc0 != 0x80
}

fn count(bytes: &[u8], matches: impl Fn(u8) -> bool) -> usize {
    bytes.iter().filter(|byte| matches(**byte)).count()
}

fn push_char(utf8: &mut Vec<u8>, char: char) {
    if let Ok(ascii) = u8::try_from(u32::from(char))
        && ascii.is_ascii()
    {
        utf8.push(ascii);
    } else {
        utf8.extend_from_slice(char.encode_utf8(&mut [0; 4]).as_bytes());
    }
}

/// As browsers decode it: the five bytes without a letter are control characters.
fn windows_1252(byte: u8) -> char {
    const HIGH: [char; 32] = [
        '\u{20ac}', '\u{81}', '\u{201a}', '\u{192}', '\u{201e}', '\u{2026}', '\u{2020}',
        '\u{2021}', '\u{2c6}', '\u{2030}', '\u{160}', '\u{2039}', '\u{152}', '\u{8d}', '\u{17d}',
        '\u{8f}', '\u{90}', '\u{2018}', '\u{2019}', '\u{201c}', '\u{201d}', '\u{2022}', '\u{2013}',
        '\u{2014}', '\u{2dc}', '\u{2122}', '\u{161}', '\u{203a}', '\u{153}', '\u{9d}', '\u{17e}',
        '\u{178}',
    ];
    let high = byte
        .checked_sub(0x80)
        .and_then(|at| HIGH.get(usize::from(at)));
    high.copied().unwrap_or(char::from(byte))
}
