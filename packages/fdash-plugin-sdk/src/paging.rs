use std::ops::Range;

use crate::failure;
use crate::types::{ErrorCode, PluginError};

/// Entries per page, so that a page stays a small message.
const PAGE: usize = 1000;

/// Which of `length` entries belong to the page at `cursor`, and the cursor of the next one.
pub fn page(
    length: usize,
    cursor: Option<&str>,
) -> Result<(Range<usize>, Option<String>), PluginError> {
    let start = cursor.map_or(Some(0), |cursor| cursor.parse().ok());
    let start = start
        .filter(|start| *start <= length)
        .ok_or_else(|| failure(ErrorCode::InvalidInput, "Unknown listing cursor"))?;
    let end = length.min(start.saturating_add(PAGE));
    Ok((start..end, (end < length).then(|| end.to_string())))
}

#[cfg(test)]
mod tests {
    use super::{PAGE, page};

    #[test]
    fn pages_follow_each_other_to_the_end() {
        let (first, next) = page(PAGE + 1, None).expect("a page");
        assert_eq!(first, 0..PAGE);
        let (last, end) = page(PAGE + 1, next.as_deref()).expect("a page");
        assert_eq!((last, end), (PAGE..PAGE + 1, None));
        assert_eq!(page(0, None).expect("a page"), (0..0, None));
    }

    #[test]
    fn a_cursor_of_somebody_else_is_refused() {
        for cursor in ["", "x", "-1", "11", "99999999999999999999999"] {
            assert!(page(10, Some(cursor)).is_err(), "{cursor}");
        }
    }
}
