//! Counterpart of `packages/contracts/src/plugins/network-allowlist.ts`.

use url::Url;

/// Whether a plugin may request `url` with the manifest's `permissions.network`: only `http:` and
/// `https:`, no user name or password. An entry is a host, optionally with `:port`, or `*.` and a
/// domain for its subdomains, not the domain itself. An entry without a port allows the scheme's
/// default port only.
pub fn network_allows<S: AsRef<str>>(url: &str, allowlist: &[S]) -> bool {
    let Ok(url) = Url::parse(url) else {
        return false;
    };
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
