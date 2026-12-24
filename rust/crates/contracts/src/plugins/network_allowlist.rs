//! Counterpart of `packages/contracts/src/plugins/network-allowlist.ts`.

use url::Url;

/// Why a plugin may not request a URL.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RefusedUrl {
    Invalid,
    /// The host, with its port when that is not the scheme's own.
    NotAllowed(String),
}

/// Whether a plugin may request `url` with the manifest's `permissions.network`: only `http:` and
/// `https:`, no user name or password. An entry is a host, optionally with `:port`, or `*.` and a
/// domain for its subdomains, not the domain itself. An entry without a port allows the scheme's
/// default port only.
pub fn network_allows<S: AsRef<str>>(url: &str, allowlist: &[S]) -> bool {
    allowed_url(url, allowlist).is_ok()
}

/// `url` in the form that was checked, when [`network_allows`] it.
pub fn allowed_url<S: AsRef<str>>(url: &str, allowlist: &[S]) -> Result<String, RefusedUrl> {
    let url = Url::parse(url).map_err(|_| RefusedUrl::Invalid)?;
    if is_allowed(&url, allowlist) {
        return Ok(url.into());
    }
    let host = url.host_str().unwrap_or_default();
    Err(RefusedUrl::NotAllowed(match url.port() {
        Some(port) => format!("{host}:{port}"),
        None => host.to_owned(),
    }))
}

fn is_allowed<S: AsRef<str>>(url: &Url, allowlist: &[S]) -> bool {
    let has_user =
        !url.username().is_empty() || url.password().is_some_and(|text| !text.is_empty());
    let (Some(host), Some(port)) = (url.host_str(), url.port_or_known_default()) else {
        return false;
    };
    let is_web = matches!(url.scheme(), "http" | "https");
    let default_port = if url.scheme() == "https" { 443 } else { 80 };
    is_web
        && !has_user
        && allowlist
            .iter()
            .any(|entry| allows(entry.as_ref(), host, port, default_port))
}

fn allows(entry: &str, host: &str, port: u16, default_port: u16) -> bool {
    let entry = entry.to_ascii_lowercase();
    let (pattern, entry_port) = match entry.split_once(':') {
        Some((pattern, port)) => (pattern, port.parse().ok()),
        None => (entry.as_str(), Some(default_port)),
    };
    let same_host = match pattern.strip_prefix('*') {
        Some(domain) if domain.starts_with('.') => host.ends_with(domain),
        _ => host == pattern,
    };
    same_host && entry_port == Some(port)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_url_is_answered_as_it_was_checked_or_with_the_reason() {
        let check = |url| allowed_url(url, &["movies.example"]);
        assert_eq!(
            check("https://Movies.example:443/a/../b?q=\u{e9}"),
            Ok("https://movies.example/b?q=%C3%A9".to_owned())
        );
        let refused = |host: &str| Err(RefusedUrl::NotAllowed(host.to_owned()));
        assert_eq!(
            check("http://movies.example:8080/"),
            refused("movies.example:8080")
        );
        assert_eq!(check("https://evil.example/"), refused("evil.example"));
        assert_eq!(check("movies"), Err(RefusedUrl::Invalid));
    }
}
