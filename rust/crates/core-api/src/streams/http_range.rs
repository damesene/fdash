//! Counterpart of `apps/server/src/transport/http/http-range.ts`.

use fdash_application::use_cases::ContentRange;

/// What a `Range` header asks for (RFC 9110, 14.1).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) enum RequestedRange {
    /// No usable range (absent header, other units, several ranges, which a server may ignore).
    Whole,
    /// Answered with 416.
    Unsatisfiable,
    Part(ContentRange),
}

/// Reads a `Range` header (`bytes=a-b`, `bytes=a-`, `bytes=-n`) against a file size.
pub(super) fn parse_range(header: Option<&str>, size: u64) -> RequestedRange {
    let numbers = header.and_then(|header| header.trim().strip_prefix("bytes="));
    let Some((first, last)) = numbers.and_then(|numbers| numbers.split_once('-')) else {
        return RequestedRange::Whole;
    };
    if !is_digits(first) || !is_digits(last) {
        return RequestedRange::Whole;
    }
    match (first.is_empty(), last.is_empty()) {
        (true, true) => RequestedRange::Whole,
        (true, false) => {
            let suffix = position(last);
            if suffix == 0 || size == 0 {
                return RequestedRange::Unsatisfiable;
            }
            let start = size.saturating_sub(suffix);
            RequestedRange::Part(ContentRange { start, end: size })
        }
        (false, open_end) => {
            let start = position(first);
            if start >= size {
                return RequestedRange::Unsatisfiable;
            }
            let last = if open_end { size } else { position(last) };
            let end = size.min(last.saturating_add(1));
            if end <= start {
                return RequestedRange::Whole;
            }
            RequestedRange::Part(ContentRange { start, end })
        }
    }
}

fn is_digits(text: &str) -> bool {
    text.bytes().all(|byte| byte.is_ascii_digit())
}

/// The number of `digits`; one beyond `u64` is past the end of every file.
fn position(digits: &str) -> u64 {
    digits.parse().unwrap_or(u64::MAX)
}

#[cfg(test)]
mod tests {
    use fdash_application::use_cases::ContentRange;

    use super::RequestedRange::{self, Part, Unsatisfiable, Whole};
    use super::parse_range;

    fn range(header: &str, size: u64) -> RequestedRange {
        parse_range(Some(header), size)
    }

    fn part(start: u64, end: u64) -> RequestedRange {
        Part(ContentRange { start, end })
    }

    #[test]
    fn reads_the_three_forms_of_a_single_range() {
        assert_eq!(range("bytes=0-3", 10), part(0, 4));
        assert_eq!(range("bytes=4-", 10), part(4, 10));
        assert_eq!(range("bytes=-3", 10), part(7, 10));
        assert_eq!(range(" bytes=2-2 ", 10), part(2, 3));
    }

    #[test]
    fn cuts_a_range_to_the_file() {
        assert_eq!(range("bytes=5-99", 10), part(5, 10));
        assert_eq!(range("bytes=-99", 10), part(0, 10));
        assert_eq!(range("bytes=0-99999999999999999999999", 10), part(0, 10));
    }

    #[test]
    fn refuses_a_range_outside_the_file() {
        for (header, size) in [
            ("bytes=10-", 10),
            ("bytes=10-12", 10),
            ("bytes=-0", 10),
            ("bytes=0-", 0),
            ("bytes=-1", 0),
            ("bytes=99999999999999999999999-", 10),
        ] {
            assert_eq!(range(header, size), Unsatisfiable, "{header} of {size}");
        }
    }

    #[test]
    fn ignores_what_is_no_single_range_of_bytes() {
        assert_eq!(parse_range(None, 10), Whole);
        for header in [
            "",
            "bytes=",
            "bytes=-",
            "bytes=a-b",
            "items=0-1",
            "bytes=0-1,3-4",
        ] {
            assert_eq!(range(header, 10), Whole, "{header}");
        }
        assert_eq!(range("bytes=5-3", 10), Whole);
        assert_eq!(range("bytes=1--2", 10), Whole);
        assert_eq!(range("bytes=+1-2", 10), Whole);
    }
}
