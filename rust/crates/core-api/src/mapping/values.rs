//! No counterpart: unions of fixed texts and times, which TypeScript passes on as they are.

/// A function between enums with the same variants. A variant that only the first has does not compile.
macro_rules! map_values {
    ($visible:vis $name:ident: $from:ident => $to:ident { $($variant:ident),+ $(,)? }) => {
        $visible fn $name(value: $from) -> $to {
            match value { $($from::$variant => $to::$variant),+ }
        }
    };
}
pub(crate) use map_values;

/// A time of the clock on the wire, where none is before 1970.
pub(crate) fn timestamp(ms: i64) -> u64 {
    u64::try_from(ms).unwrap_or(0)
}
