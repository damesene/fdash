//! Whole numbers in the `f64` of JavaScript, and the text JavaScript gives a number.

/// `Number.MAX_SAFE_INTEGER`: whole numbers up to it are exact.
pub const MAX_SAFE_INTEGER: i64 = 9_007_199_254_740_991;

/// The whole number `value` is, when it is one JavaScript holds exactly.
#[expect(
    clippy::cast_possible_truncation,
    reason = "a whole number within the safe range fits in i64"
)]
pub fn to_integer(value: f64) -> Option<i64> {
    let safe = value.fract() == 0.0 && value.abs() <= from_integer(MAX_SAFE_INTEGER);
    safe.then_some(value as i64)
}

/// JavaScript's number for `value`; beyond the safe range the nearest one.
#[expect(
    clippy::cast_precision_loss,
    reason = "JavaScript loses the same digits"
)]
pub fn from_integer(value: i64) -> f64 {
    value as f64
}

/// `String(value)`: how JavaScript writes a number (`1703`, `0.1`, `1e+21`).
pub fn number_text(value: f64) -> String {
    ryu_js::Buffer::new().format(value).to_owned()
}
