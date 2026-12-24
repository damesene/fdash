//! Counterpart of `apps/server/src/transport/http/request-guard.ts`.

use fdash_application::ports::RequestMeta;
use fdash_contracts::{CSRF_HEADER, CSRF_HEADER_VALUE};
use fdash_domain::{DomainError, DomainErrorCode};
use fdash_json::Json;
use url::Url;

/// CSRF protection for changing requests (brief 12). The browser sends the proxy's session cookie
/// automatically, so such a request must carry `X-Fdash: 1` (a custom header forces a CORS preflight for
/// cross-site requests) and, when it has an `Origin`, that origin must match the origin of `publicUrl`
/// or, without one, the request's `Host`.
#[derive(Debug)]
pub(crate) struct OriginGuard {
    /// The origin of `server.publicUrl`.
    public_origin: Option<String>,
}

impl OriginGuard {
    /// `public_url` as the configuration has it, which has checked that it is a URL. No origin equals
    /// one that is none.
    pub(crate) fn new(public_url: Option<&str>) -> Self {
        let public_origin = public_url.map(|text| match Url::parse(text) {
            Ok(url) => url.origin().ascii_serialization(),
            Err(_) => text.to_owned(),
        });
        Self { public_origin }
    }

    /// Whether a changing request may go on.
    pub(crate) fn check_change(&self, request: &RequestMeta) -> Result<(), DomainError> {
        if joined(request, CSRF_HEADER).as_deref() != Some(CSRF_HEADER_VALUE) {
            return Err(denied(&format!("Missing {CSRF_HEADER} header")));
        }
        self.check_origin(request)
    }

    /// The Origin check alone, also used for WebSocket upgrades.
    pub(crate) fn check_origin(&self, request: &RequestMeta) -> Result<(), DomainError> {
        // Browsers always send Origin on cross-site requests; other clients cannot ride on cookies.
        let Some(origin) = joined(request, "origin") else {
            return Ok(());
        };
        let Ok(url) = Url::parse(&origin) else {
            let error = denied("Malformed Origin header");
            return Err(error.with_details([("origin", origin.into())]));
        };
        // With `publicUrl` the full origin (scheme, host, port) must match. Without it only the host can
        // be compared: behind a TLS-terminating proxy the server does not know the browser's scheme.
        let host = request.values("host").next();
        let (expected, matches, hint) = match &self.public_origin {
            Some(expected) => {
                let matches = url.origin().ascii_serialization() == *expected;
                (Some(expected.as_str()), matches, None)
            }
            None => (host, Some(host_of(&url).as_str()) == host, Some(HINT)),
        };
        if matches {
            return Ok(());
        }
        let text = |text: Option<&str>| text.map_or(Json::Null, Json::from);
        Err(denied("Origin does not match this server").with_details([
            ("origin", origin.into()),
            ("expected", text(expected)),
            ("hint", text(hint)),
        ]))
    }
}

const HINT: &str = "Set server.publicUrl (FDASH_PUBLIC_URL) if a proxy rewrites Host";

fn denied(message: &str) -> DomainError {
    DomainError::new(DomainErrorCode::PermissionDenied, message)
}

/// The header `name`; one that came several times is joined, so it equals no single value.
fn joined(request: &RequestMeta, name: &str) -> Option<String> {
    let values: Vec<_> = request.values(name).collect();
    (!values.is_empty()).then(|| values.join(", "))
}

/// `URL.host`: with the port unless it is the scheme's own.
fn host_of(url: &Url) -> String {
    let host = url.host_str().unwrap_or_default();
    match url.port() {
        Some(port) => format!("{host}:{port}"),
        None => host.to_owned(),
    }
}

#[cfg(test)]
mod tests {
    use fdash_application::ports::RequestMeta;

    use super::OriginGuard;

    /// Whether a request with these headers may change something.
    fn allows(public_url: Option<&str>, headers: &[(&str, &str)]) -> bool {
        let headers = headers.iter();
        let headers = headers.map(|(name, value)| ((*name).to_owned(), (*value).to_owned()));
        let request = RequestMeta {
            headers: headers.collect(),
            remote_address: None,
        };
        OriginGuard::new(public_url).check_change(&request).is_ok()
    }

    const CSRF: (&str, &str) = ("x-fdash", "1");
    const HOST: (&str, &str) = ("host", "files.local");

    #[test]
    fn a_change_needs_the_header_once() {
        assert!(allows(None, &[HOST, CSRF]));
        for headers in [&[HOST][..], &[HOST, ("x-fdash", "2")], &[HOST, CSRF, CSRF]] {
            assert!(!allows(None, headers), "{headers:?}");
        }
    }

    #[test]
    fn without_a_public_url_the_host_must_match_whatever_the_scheme() {
        let from = |origin| allows(None, &[HOST, CSRF, ("origin", origin)]);
        for origin in [
            "https://files.local",
            "http://files.local:80",
            "HTTPS://Files.Local",
        ] {
            assert!(from(origin), "{origin}");
        }
        for origin in [
            "https://files.local:8443",
            "https://evil.example",
            "null",
            "not a url",
            "file://",
        ] {
            assert!(!from(origin), "{origin}");
        }
        assert!(!allows(None, &[CSRF, ("origin", "https://files.local")]));
        let same = ("origin", "https://files.local");
        assert!(!allows(None, &[HOST, CSRF, same, same]));
    }

    #[test]
    fn a_public_url_must_match_with_scheme_and_port_whatever_the_host() {
        let from = |origin| {
            let public_url = Some("https://files.example.org/fdash");
            allows(public_url, &[HOST, CSRF, ("origin", origin)])
        };
        assert!(from("https://files.example.org"));
        assert!(from("https://files.example.org:443"));
        assert!(!from("https://files.local"));
        assert!(!from("http://files.example.org"));
    }
}
