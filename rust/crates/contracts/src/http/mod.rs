//! What describes an HTTP route: its method and which of its bodies are streams.

mod query_string;
mod revision;

pub use query_string::decode_query;
pub use revision::{parse_revision_tag, revision_tag};

use crate::generated::{ROUTES, RouteName};
use crate::schema::Schema;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum HttpMethod {
    Get,
    Post,
    Put,
    Patch,
    Delete,
}

impl HttpMethod {
    pub const fn as_str(self) -> &'static str {
        match self {
            Self::Get => "GET",
            Self::Post => "POST",
            Self::Put => "PUT",
            Self::Patch => "PATCH",
            Self::Delete => "DELETE",
        }
    }
}

/// Which body of a route is raw bytes, never JSON.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Streaming {
    Request,
    Response,
}

/// Whether a request names the revision it is based on in `If-Match` (ADR-0019).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum RevisionRule {
    Required,
    /// Without it the request creates the item, which must not exist yet.
    Optional,
}

/// One HTTP endpoint. The path is relative to `/api/v1` and has `:name` for a parameter.
#[derive(Debug)]
pub struct Route {
    pub name: RouteName,
    pub method: HttpMethod,
    pub path: &'static str,
    pub params: Option<&'static Schema>,
    pub query: Option<&'static Schema>,
    pub body: Option<&'static Schema>,
    /// `None` for a route that answers 204, or bytes when `streaming` says so.
    pub response: Option<&'static Schema>,
    pub streaming: Option<Streaming>,
    /// Changes state: needs the CSRF header and an Origin check.
    pub mutating: bool,
    /// False for a route that answers without resolving a user.
    pub needs_identity: bool,
    pub revision: Option<RevisionRule>,
    /// Largest JSON body, when it is not the server's default.
    pub body_limit_bytes: Option<u64>,
}

impl RouteName {
    /// The route's entry in the table.
    pub fn route(self) -> Option<&'static Route> {
        ROUTES.iter().find(|route| route.name == self)
    }
}
