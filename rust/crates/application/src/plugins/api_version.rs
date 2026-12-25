//! Which versions of the plugin API run on this fdash (ADR-0020), and whether a WebAssembly component can.

use fdash_domain::{SemanticVersion, satisfies_range};

/// Whether something built for the version `built` of the plugin API runs on a host that has `host`: the same
/// line (same major; for `0.x`, same minor), and nothing newer, which might use an addition the host lacks.
pub(super) fn runs_on(built: &str, host: &str) -> bool {
    SemanticVersion::parse(built).is_some() && satisfies_range(host, &format!("^{built}"))
}

/// The names of what a component imports and exports: `fdash:plugin/kv@0.6.0`.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ComponentInterfaces {
    pub imports: Vec<String>,
    pub exports: Vec<String>,
}

/// The plugin API as components name it. One rule for the install and for the process that runs them, so a
/// package that could not start is refused before.
#[derive(Debug, Clone, Copy)]
pub struct ComponentApi<'a> {
    /// Its WIT package, `fdash:plugin`.
    pub package: &'a str,
    /// The version the host links. Older lines run for JavaScript plugins only: the calls of a component are
    /// bound to the types of its version.
    pub version: &'a str,
}

impl ComponentApi<'_> {
    /// `kv` for `fdash:plugin/kv@0.6.0`; `None` for another package and for a version that does not run here.
    pub fn interface<'n>(&self, name: &'n str) -> Option<&'n str> {
        let (interface, version) = self.versioned(name)?;
        runs_on(version, self.version).then_some(interface)
    }

    /// The interface and the version of a name of this package.
    fn versioned<'n>(&self, name: &'n str) -> Option<(&'n str, &'n str)> {
        let own = name.strip_prefix(self.package)?.strip_prefix('/')?;
        Some(own.split_once('@').unwrap_or((own, "")))
    }

    /// Why the component cannot run here, for the author of the plugin.
    pub fn problem(&self, component: &ComponentInterfaces) -> Option<String> {
        let ComponentInterfaces { imports, exports } = component;
        let is_own = |name: &&String| self.versioned(name).is_some();
        let foreign: Vec<_> = imports.iter().filter(|name| !is_own(name)).collect();
        if !foreign.is_empty() {
            return Some(format!(
                "The component imports interfaces fdash does not offer: {} (build for wasm32-unknown-unknown, without WASI)",
                list(foreign)
            ));
        }
        let own = imports.iter().chain(exports).filter(is_own);
        let other: Vec<_> = own.filter(|name| self.interface(name).is_none()).collect();
        if !other.is_empty() {
            return Some(format!(
                "The component was built for another version of the plugin API; this fdash runs components for {} and older versions of the same line: {}",
                self.version,
                list(other)
            ));
        }
        let is_lifecycle = |name: &String| self.interface(name) == Some("lifecycle");
        if exports.iter().any(is_lifecycle) {
            return None;
        }
        let own: Vec<_> = exports.iter().filter(is_own).collect();
        Some(format!(
            "The component must export {}/lifecycle@{}; it exports {}",
            self.package,
            self.version,
            if own.is_empty() {
                "none of them".to_owned()
            } else {
                list(own)
            }
        ))
    }
}

fn list(names: Vec<&String>) -> String {
    let names: Vec<_> = names.into_iter().map(String::as_str).collect();
    names.join(", ")
}

#[cfg(test)]
mod tests {
    use super::{ComponentApi, ComponentInterfaces, runs_on};

    #[test]
    fn a_plugin_runs_on_its_line_from_the_version_it_was_built_for() {
        for (built, host, runs) in [
            ("0.6.0", "0.6.0", true),
            ("0.6.0", "0.6.4", true),
            ("0.6.1", "0.6.0", false),
            ("0.5.0", "0.6.0", false),
            ("0.7.0", "0.6.0", false),
            ("1.2.3", "1.4.0", true),
            ("1.4.0", "1.2.3", false),
            ("1.0.0", "2.0.0", false),
            ("", "0.6.0", false),
            ("garbage", "garbage", false),
            // A version, never a range.
            ("0.5.0 || ^0.6.0", "0.6.0", false),
        ] {
            assert_eq!(runs_on(built, host), runs, "{built} on {host}");
        }
    }

    #[test]
    fn a_component_that_cannot_start_is_refused_with_the_reason() {
        let api = ComponentApi {
            package: "acme:api",
            version: "0.6.1",
        };
        let problem = |imports: &[&str], exports: &[&str]| {
            let names = |names: &[&str]| names.iter().map(|name| (*name).to_owned()).collect();
            let (imports, exports) = (names(imports), names(exports));
            api.problem(&ComponentInterfaces { imports, exports })
        };
        let lifecycle = "acme:api/lifecycle@0.6.0";
        assert_eq!(problem(&["acme:api/kv@0.6.1"], &[lifecycle]), None);
        // What a component exports besides is its own matter.
        assert_eq!(problem(&[], &[lifecycle, "acme:other/thing@9.0.0"]), None);
        for (imports, exports, reason) in [
            (
                &["wasi:cli/environment@0.2.0"][..],
                &[lifecycle][..],
                "without WASI",
            ),
            (&["acme:api-x/kv@0.6.0"], &[lifecycle], "does not offer"),
            (
                &["acme:api/kv@0.6.2"],
                &[lifecycle],
                "another version of the plugin API",
            ),
            (
                &["acme:api/kv"],
                &[lifecycle],
                "another version of the plugin API",
            ),
            (&[], &["acme:api/lifecycle@0.5.0"], "lifecycle@0.5.0"),
            (
                &[],
                &["acme:api/commands@0.6.0"],
                "it exports acme:api/commands",
            ),
            (&[], &[], "must export acme:api/lifecycle@0.6.1"),
        ] {
            let problem = problem(imports, exports).unwrap();
            assert!(problem.contains(reason), "{problem}");
        }
    }
}
