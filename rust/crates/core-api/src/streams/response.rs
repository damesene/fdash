//! Counterpart of `apps/server/src/transport/fetch/fetch-responses.ts` and `http/http-status.ts`.

use std::borrow::Cow;
use std::fmt;

use bytes::Bytes;
use fdash_application::ports::ByteSource;
use fdash_contracts::{
    API_VERSION, API_VERSION_HEADER, ApiError, BUILD_VERSION_HEADER, ErrorCode, Wire as _,
    revision_tag,
};

use super::security_headers::{CAPABILITY_PREFLIGHT_HEADERS, DEFAULT_CSP, HeaderSet};
use crate::dispatch::Answer;

const JSON_TYPE: &str = "application/json; charset=utf-8";

/// The single place where error codes become HTTP statuses (brief 5.5).
pub fn status_of(code: ErrorCode) -> u16 {
    match code {
        ErrorCode::InvalidName | ErrorCode::ValidationError => 400,
        ErrorCode::PermissionDenied | ErrorCode::OutsideRoot | ErrorCode::RootReadOnly => 403,
        ErrorCode::NotFound => 404,
        ErrorCode::AlreadyExists
        | ErrorCode::NotADirectory
        | ErrorCode::Cycle
        | ErrorCode::Cancelled
        | ErrorCode::Conflict
        | ErrorCode::InvalidTransition
        | ErrorCode::UploadInterrupted
        | ErrorCode::DownloadInterrupted => 409,
        ErrorCode::PlanExpired => 410,
        ErrorCode::IoError
        | ErrorCode::WorkerCrashed
        | ErrorCode::WorkerUnresponsive
        | ErrorCode::ProtocolError => 500,
        ErrorCode::Unsupported => 501,
        ErrorCode::PluginError => 502,
        ErrorCode::NoSpace => 507,
    }
}

/// Response headers in the order they were set; the names are in lower case.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ResponseHeaders(Vec<(&'static str, Cow<'static, str>)>);

impl ResponseHeaders {
    /// Sets a header; one that is there already gets the new value.
    pub fn set(&mut self, name: &'static str, value: impl Into<Cow<'static, str>>) {
        let value = value.into();
        match self.0.iter_mut().find(|(known, _)| *known == name) {
            Some((_, old)) => *old = value,
            None => self.0.push((name, value)),
        }
    }

    pub fn get(&self, name: &str) -> Option<&str> {
        let named = self.0.iter().find(|(known, _)| *known == name);
        named.map(|(_, value)| value.as_ref())
    }

    pub fn iter(&self) -> impl Iterator<Item = (&'static str, &str)> {
        self.0.iter().map(|(name, value)| (*name, value.as_ref()))
    }
}

pub enum ResponseBody {
    Empty,
    Whole(Bytes),
    /// Bytes as they come. A failure ends the response short; whoever drops them early gave up.
    Stream(ByteSource),
}

impl fmt::Debug for ResponseBody {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Empty => formatter.write_str("Empty"),
            Self::Whole(bytes) => write!(formatter, "Whole({} bytes)", bytes.len()),
            Self::Stream(_) => formatter.write_str("Stream"),
        }
    }
}

/// A response of any route, for a transport to send.
#[derive(Debug)]
pub struct StreamResponse {
    pub status: u16,
    pub headers: ResponseHeaders,
    pub body: ResponseBody,
}

impl StreamResponse {
    pub fn new(status: u16, body: ResponseBody) -> Self {
        Self {
            status,
            headers: ResponseHeaders::default(),
            body,
        }
    }

    /// The answer of a JSON route: 200 with the revision as `ETag`, or 204 without a body.
    pub fn json(answer: Answer) -> Self {
        let mut response = match answer.text {
            Some(text) => Self::new(200, ResponseBody::Whole(text)).with("content-type", JSON_TYPE),
            None => Self::new(204, ResponseBody::Empty),
        };
        if let Some(revision) = answer.revision {
            response.headers.set("etag", revision_tag(revision));
        }
        response
    }

    /// An error body of the contracts with the status of its code.
    pub fn error(error: &ApiError) -> Self {
        let text = Bytes::from(error.to_json_text());
        Self::new(status_of(error.error.code), ResponseBody::Whole(text))
            .with("content-type", JSON_TYPE)
    }

    /// The answer to a CORS preflight of a capability URL.
    pub fn capability_preflight() -> Self {
        Self::new(204, ResponseBody::Empty).with_all(CAPABILITY_PREFLIGHT_HEADERS)
    }

    #[must_use]
    pub fn with(mut self, name: &'static str, value: impl Into<Cow<'static, str>>) -> Self {
        self.headers.set(name, value);
        self
    }

    #[must_use]
    pub(super) fn with_all(mut self, headers: HeaderSet) -> Self {
        for (name, value) in headers {
            self.headers.set(name, *value);
        }
        self
    }

    /// Every response names the API and build version, so any client notices a skew (C3). One that set
    /// no policy of its own (JSON, errors) gets the one that allows nothing.
    #[must_use]
    pub fn with_versions(mut self, build: &str) -> Self {
        self.headers.set(API_VERSION_HEADER, API_VERSION);
        self.headers.set(BUILD_VERSION_HEADER, build.to_owned());
        if self.headers.get("content-security-policy").is_none() {
            self.headers.set("content-security-policy", DEFAULT_CSP);
        }
        self
    }
}

#[cfg(test)]
mod tests {
    use fdash_contracts::{ApiError, ErrorBody, ErrorCode};

    use super::{ResponseBody, StreamResponse};
    use crate::dispatch::Answer;

    #[test]
    fn a_json_answer_carries_its_revision_and_the_versions() {
        let answer = Answer {
            text: Some("{}".into()),
            revision: Some(3),
        };
        let response = StreamResponse::json(answer).with_versions("1.2.3");
        assert_eq!(response.status, 200);
        assert_eq!(response.headers.get("etag"), Some("\"3\""));
        assert_eq!(response.headers.get("x-fdash-build"), Some("1.2.3"));
        let policy = response.headers.get("content-security-policy").unwrap();
        assert!(policy.starts_with("default-src 'none'"));
    }

    #[test]
    fn an_answer_without_a_body_is_204_and_an_error_has_the_status_of_its_code() {
        let nothing = Answer {
            text: None,
            revision: None,
        };
        let empty = StreamResponse::json(nothing);
        assert!(matches!(
            (empty.status, empty.body),
            (204, ResponseBody::Empty)
        ));
        let error = ErrorBody {
            code: ErrorCode::NoSpace,
            message: "Full".into(),
            details: None,
        };
        let response = StreamResponse::error(&ApiError { error });
        assert_eq!(response.status, 507);
        assert!(matches!(response.body, ResponseBody::Whole(text)
            if text == r#"{"error":{"code":"NO_SPACE","message":"Full"}}"#));
    }
}
