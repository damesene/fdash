//! The answer of a handler, written once as JSON text.

use std::fmt;

use bytes::Bytes;
use fdash_contracts::Wire;
use fdash_json::Json;

/// What a handler answers: a value of the contracts, or nothing for a route without a response body.
pub struct Reply {
    body: Option<Box<dyn Body>>,
    revision: Option<u64>,
}

/// The two ways to write any [`Wire`] type.
trait Body: Send {
    fn text(&self) -> String;
    fn json(&self) -> Json;
}

impl<T: Wire + Send> Body for T {
    fn text(&self) -> String {
        self.to_json_text()
    }

    fn json(&self) -> Json {
        self.to_json()
    }
}

impl fmt::Debug for Reply {
    /// Without the body, which may be large and is the user's.
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        let mut fields = formatter.debug_struct("Reply");
        fields.field("revision", &self.revision);
        fields.finish_non_exhaustive()
    }
}

impl Reply {
    pub fn new(body: impl Wire + Send + 'static) -> Self {
        Self {
            body: Some(Box::new(body)),
            revision: None,
        }
    }

    /// An answer that carries a `revision` (the `ETag` over HTTP).
    pub fn revised(body: impl Wire + Send + 'static, revision: u64) -> Self {
        Self {
            revision: Some(revision),
            ..Self::new(body)
        }
    }

    pub fn empty() -> Self {
        Self {
            body: None,
            revision: None,
        }
    }

    pub(crate) fn to_json(&self) -> Option<Json> {
        self.body.as_ref().map(|body| body.json())
    }

    pub(crate) fn into_answer(self) -> Answer {
        Answer {
            text: self.body.map(|body| body.text().into()),
            revision: self.revision,
        }
    }
}

/// The answer of a JSON route, ready to send. A copy shares the text.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Answer {
    /// The response body as JSON; absent for a route that answers without one.
    pub text: Option<Bytes>,
    /// The revision of the answered value, for the `ETag` of an HTTP response.
    pub revision: Option<u64>,
}
