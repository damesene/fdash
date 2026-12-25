//! Why a stream toward a plugin failed, as the number of the frame that says so (`MAX_ABORT_REASON`).

use crate::generated::plugin_runtime::{ERROR_CODE_SCHEMA, ErrorCode};
use crate::schema::{Literal, Schema};

fn texts() -> impl Iterator<Item = &'static str> {
    let values = match &ERROR_CODE_SCHEMA {
        Schema::Values(values) => *values,
        _ => &[],
    };
    values.iter().filter_map(|value| match value {
        Literal::Text(text) => Some(*text),
        _ => None,
    })
}

impl ErrorCode {
    /// Its place in the list of the WIT, from 1; 0 says nothing.
    pub fn stream_reason(self) -> u8 {
        let place = texts().position(|text| text == self.as_str());
        place
            .and_then(|place| u8::try_from(place + 1).ok())
            .unwrap_or_default()
    }

    pub fn of_stream_reason(reason: u8) -> Option<Self> {
        let place = usize::from(reason).checked_sub(1)?;
        texts().nth(place).and_then(Self::from_text)
    }
}

#[cfg(test)]
mod tests {
    use super::{ErrorCode, texts};

    #[test]
    fn every_code_has_a_number_of_its_own() {
        assert_eq!(ErrorCode::NotFound.stream_reason(), 1);
        for text in texts() {
            let code = ErrorCode::from_text(text).unwrap();
            assert_eq!(
                ErrorCode::of_stream_reason(code.stream_reason()),
                Some(code)
            );
        }
        assert_eq!(ErrorCode::of_stream_reason(0), None);
        assert_eq!(ErrorCode::of_stream_reason(u8::MAX), None);
    }
}
