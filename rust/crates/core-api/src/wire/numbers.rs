//! Numbers between the contracts, where they are JavaScript's, and the domain, where they are whole.

use fdash_json::{MAX_SAFE_INTEGER, from_integer, to_integer};

/// A size or time the contract does not declare as whole. Its fraction means nothing and is dropped; what
/// is beyond the safe range is its end.
pub(super) fn whole(number: f64) -> i64 {
    to_integer(number.floor()).unwrap_or(if number < 0.0 {
        -MAX_SAFE_INTEGER
    } else {
        MAX_SAFE_INTEGER
    })
}

/// As [`whole`], for a number from 0.
pub(super) fn whole_size(number: f64) -> u64 {
    u64::try_from(whole(number)).unwrap_or(0)
}

pub(super) fn size_to_dto(size: u64) -> f64 {
    from_integer(i64::try_from(size).unwrap_or(i64::MAX))
}

pub fn count_to_dto(count: usize) -> u64 {
    u64::try_from(count).unwrap_or(u64::MAX)
}

/// A count or index; one that no memory can hold is the largest.
pub fn count_from_dto(count: u64) -> usize {
    usize::try_from(count).unwrap_or(usize::MAX)
}

#[cfg(test)]
mod tests {
    use super::{size_to_dto, whole, whole_size};

    #[test]
    fn a_number_is_whole_and_within_its_range() {
        assert_eq!(whole(-1.5), -2);
        assert_eq!(whole(1e300), 9_007_199_254_740_991);
        assert_eq!(whole_size(-3.0), 0);
        assert_eq!(whole_size(12.9), 12);
        assert!((size_to_dto(4096) - 4096.0).abs() < f64::EPSILON);
    }
}
