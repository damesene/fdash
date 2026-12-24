//! Counterpart of `packages/core-api/src/mapping/api-error.ts`.

use std::cmp::Reverse;

use fdash_contracts::{ApiError, ErrorBody};
use fdash_domain::{DomainError, readable_text};
use fdash_json::{Json, JsonObject, WireText};

use crate::wire::error_code_to_dto;

/// The places of the configured roots in the system, which no client may learn.
#[derive(Debug, Clone, Default)]
pub(crate) struct OsPaths(Vec<String>);

impl OsPaths {
    pub(crate) fn new(paths: impl IntoIterator<Item = String>) -> Self {
        // Longest first, so a nested root is not half-replaced by its parent; "/" alone is not redacted.
        let mut paths: Vec<_> = paths.into_iter().filter(|path| path.len() > 1).collect();
        paths.sort_by_key(|path| Reverse(path.len()));
        Self(paths)
    }

    fn redact(&self, text: String) -> String {
        self.0.iter().fold(text, |text, path| {
            if text.contains(path.as_str()) {
                text.replace(path.as_str(), "<root>")
            } else {
                text
            }
        })
    }

    /// Error texts may echo unchecked input; `readable_text` keeps them well-formed Unicode.
    fn redact_wire(&self, text: &WireText) -> WireText {
        self.redact(readable_text(text)).into()
    }

    fn redact_value(&self, value: &Json) -> Json {
        match value {
            Json::Text(text) => Json::Text(self.redact_wire(text)),
            Json::List(items) => {
                Json::List(items.iter().map(|item| self.redact_value(item)).collect())
            }
            Json::Object(object) => Json::Object(self.redact_object(object)),
            Json::Null | Json::Bool(_) | Json::Number(_) => value.clone(),
        }
    }

    fn redact_object(&self, object: &JsonObject) -> JsonObject {
        let shown = object.iter().filter(|(key, _)| !names_os_value(key));
        shown
            .map(|(key, value)| (key.clone(), self.redact_value(value)))
            .collect()
    }
}

/// `os`, `osPath`, `os_path`, but not `oscillation`.
fn names_os_value(key: &WireText) -> bool {
    let rest = key.as_str().and_then(|key| key.strip_prefix("os"));
    rest.is_some_and(|rest| {
        let next = rest.bytes().next();
        next.is_none_or(|next| next.is_ascii_uppercase() || next == b'_')
    })
}

/// Maps a domain error to the wire envelope. Adapters must never put OS paths into `details`; as a
/// second line of defence this drops keys starting with `os` and replaces a configured OS root path in
/// any text with `<root>` (brief 5.1, 12).
pub(crate) fn to_api_error(error: &DomainError, os_paths: &OsPaths) -> ApiError {
    ApiError {
        error: ErrorBody {
            code: error_code_to_dto(error.code),
            message: os_paths.redact(error.message.clone()).into(),
            details: error
                .details
                .as_ref()
                .map(|details| os_paths.redact_object(details)),
        },
    }
}

#[cfg(test)]
mod tests {
    use fdash_contracts::Wire as _;
    use fdash_domain::{DomainError, DomainErrorCode};
    use fdash_json::{Json, WireText};

    use super::{OsPaths, to_api_error};

    fn os_paths() -> OsPaths {
        OsPaths::new(["/srv/media", "/srv/media/archive", "/"].map(str::to_owned))
    }

    fn with_details(message: &str, details: &str) -> DomainError {
        let Json::Object(details) = Json::parse(details).unwrap() else {
            panic!("details are an object")
        };
        DomainError {
            details: Some(details),
            ..DomainError::new(DomainErrorCode::IoError, message)
        }
    }

    #[test]
    fn never_lets_os_root_paths_or_os_keys_reach_the_client() {
        let error = with_details(
            "EACCES: permission denied, open '/srv/media/archive/a.txt'",
            r#"{"reason":"EACCES","osPath":"/srv/media/a.txt","os_path":"/srv/media/b.txt","os":"/srv/media",
            "path":"/media/a.txt","nested":{"cause":"stat /srv/media/x failed","list":["/srv/media/y",3]}}"#,
        );
        assert_eq!(
            to_api_error(&error, &os_paths()).to_json_text(),
            concat!(
                r#"{"error":{"code":"IO_ERROR","message":"EACCES: permission denied, open '<root>/a.txt'","#,
                r#""details":{"reason":"EACCES","path":"/media/a.txt","#,
                r#""nested":{"cause":"stat <root>/x failed","list":["<root>/y",3]}}}}"#
            )
        );
    }

    #[test]
    fn keeps_details_without_os_paths() {
        let details = r#"{"path":"/media/a","oscillation":1}"#;
        let body = to_api_error(&with_details("Entry not found", details), &os_paths());
        let kept = body.error.details.map(Json::Object);
        assert_eq!(kept, Some(Json::parse(details).unwrap()));
    }

    #[test]
    fn never_puts_lone_surrogates_into_an_error_body() {
        let path = WireText::from_utf16(&[u16::from(b'a'), 0xDCFF]);
        let list = vec![WireText::from_utf16(&[0xDFFF]).into()];
        let error = DomainError::new(DomainErrorCode::ValidationError, "Bad name")
            .with_details([("path", path.into()), ("list", Json::List(list))]);
        let details = to_api_error(&error, &OsPaths::default()).error.details;
        let details = details.map(|details| Json::Object(details).to_text());
        let expected = r#"{"path":"a\\xFF","list":["\\uDFFF"]}"#;
        assert_eq!(details.as_deref(), Some(expected));
    }
}
