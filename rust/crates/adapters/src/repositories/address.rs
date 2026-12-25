//! Which addresses fdash asks for an index or a package, and where a redirect leads.

use ureq::http::Uri;

/// Only `https:`, and in the tests of fdash one origin of this machine (`FDASH_TEST_PLUGIN_REPOSITORY`).
#[derive(Debug, Clone, Default)]
pub(super) struct AllowedAddresses {
    /// `http://127.0.0.1:4711`.
    pub(super) test_origin: Option<String>,
}

impl AllowedAddresses {
    pub(super) fn allows(&self, url: &str) -> bool {
        let Ok(uri) = url.parse::<Uri>() else {
            return false;
        };
        let Some(authority) = uri.authority() else {
            return false;
        };
        // `https://trusted.example@other.example/` looks like another host than it is.
        if authority.as_str().contains('@') || uri.host().is_none_or(str::is_empty) {
            return false;
        }
        match uri.scheme_str() {
            Some("https") => true,
            Some("http") => {
                let origin = format!("http://{authority}");
                self.test_origin.as_ref() == Some(&origin)
            }
            _ => false,
        }
    }
}

/// Where a redirect from `url` leads: a whole address, one without its scheme, or a path from the root. `None` for
/// any other form, which no server of packages is known to send.
pub(super) fn redirected(url: &str, location: &str) -> Option<String> {
    let location = location.split('#').next()?;
    if location.starts_with("https://") || location.starts_with("http://") {
        return Some(location.to_owned());
    }
    let from: Uri = url.parse().ok()?;
    let scheme = from.scheme_str()?;
    if location.starts_with("//") {
        return Some(format!("{scheme}:{location}"));
    }
    let is_path = location.starts_with('/');
    is_path.then(|| Some(format!("{scheme}://{}{location}", from.authority()?)))?
}

#[cfg(test)]
mod tests {
    use super::{AllowedAddresses, redirected};

    #[test]
    fn allows_https_and_the_one_origin_of_a_test() {
        let product = AllowedAddresses::default();
        assert!(product.allows("https://plugins.example/index.json"));
        for refused in [
            "http://plugins.example/index.json",
            "http://127.0.0.1:4711/index.json",
            "https://plugins.example@other.example/index.json",
            "file:///etc/passwd",
            "/index.json",
            "https://",
            "https://a b/",
            "",
        ] {
            assert!(!product.allows(refused), "{refused}");
        }
        let test = AllowedAddresses {
            test_origin: Some("http://127.0.0.1:4711".to_owned()),
        };
        assert!(test.allows("http://127.0.0.1:4711/index.json"));
        assert!(test.allows("https://plugins.example/index.json"));
        for refused in [
            "http://127.0.0.1:4712/index.json",
            "http://127.0.0.1:4711@other.example/",
            "http://other.example:4711/",
        ] {
            assert!(!test.allows(refused), "{refused}");
        }
    }

    #[test]
    fn follows_the_forms_a_redirect_has() {
        let to = |location| redirected("https://a.example:8443/x/y?z", location);
        let some = |url: &str| Some(url.to_owned());
        assert_eq!(to("https://b.example/p#part"), some("https://b.example/p"));
        assert_eq!(to("http://b.example/p"), some("http://b.example/p"));
        assert_eq!(to("//b.example/p"), some("https://b.example/p"));
        assert_eq!(to("/p?q=1"), some("https://a.example:8443/p?q=1"));
        assert_eq!(to("p"), None);
        assert_eq!(to(""), None);
    }
}
