//! The repository that takes the place of the standard one in the tests of fdash.

/// The full link of its index. Only `http:` on this machine itself: it does not weaken the rule that everything else
/// is `https:` (ADR-0047).
pub(crate) const TEST_REPOSITORY_VARIABLE: &str = "FDASH_TEST_PLUGIN_REPOSITORY";

/// See [`TEST_REPOSITORY_VARIABLE`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct TestRepository {
    /// The full link of its index.
    pub(crate) url: String,
    /// The only origin that may be asked without `https:`.
    pub(crate) origin: String,
}

impl TestRepository {
    /// Any other address than one of this machine is refused.
    pub(crate) fn at(url: String) -> Result<Self, String> {
        let origin = || {
            let (host, _) = url.strip_prefix("http://")?.split_once('/')?;
            let (name, port) = host.split_once(':')?;
            port.parse::<u16>().ok()?;
            matches!(name, "127.0.0.1" | "localhost").then(|| format!("http://{host}"))
        };
        let origin = origin().ok_or_else(|| {
            format!(
                "{TEST_REPOSITORY_VARIABLE} is for tests of fdash and takes only http://127.0.0.1:<port>/<file>"
            )
        })?;
        Ok(Self { url, origin })
    }
}

#[cfg(test)]
mod tests {
    use super::TestRepository;

    #[test]
    fn a_test_repository_is_on_this_machine() {
        let repository = |url: &str| TestRepository::at(url.to_owned());
        let read = repository("http://127.0.0.1:4711/a/index.json").unwrap();
        assert_eq!(read.origin, "http://127.0.0.1:4711");
        assert_eq!(read.url, "http://127.0.0.1:4711/a/index.json");
        for refused in [
            "http://plugins.example:80/index.json",
            "https://plugins.example/index.json",
            "http://127.0.0.1/index.json",
            "http://127.0.0.1:80@plugins.example/index.json",
            "http://127.0.0.1:4711",
            "",
        ] {
            assert!(repository(refused).is_err(), "{refused}");
        }
    }
}
