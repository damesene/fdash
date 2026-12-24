//! Counterpart of `packages/adapters-node/src/process/child-environment.ts`.

use std::ffi::OsString;

/// Variables every Windows process needs whatever it runs: Winsock, the random number generator and
/// the loader find system libraries through `SystemRoot` and `windir`, and Node falls back to `TEMP`.
/// They describe the OS installation, never the user or a secret.
const WINDOWS_SYSTEM_VARIABLES: [&str; 5] = ["SystemRoot", "SystemDrive", "windir", "TEMP", "TMP"];

/// Where Linux looks for libraries before the system's folders. Node needs one that not every system has, so the
/// desktop app brings it and names its folder here. Each process hands it on, because a worker starts
/// plugin processes too.
const LINUX_SYSTEM_VARIABLES: [&str; 1] = ["LD_LIBRARY_PATH"];

/// The environment of a child process: exactly the spec's variables (nothing is inherited, so no
/// secret of the parent leaks into a worker or a plugin), plus those of the system, taken from `system` (the
/// parent's environment) and on Windows matched without regard to case, as Windows does. The spec's own
/// variables win.
pub fn child_environment(
    spec: &[(String, String)],
    windows: bool,
    system: &[(OsString, OsString)],
) -> Vec<(OsString, OsString)> {
    let same = |a: &str, b: &str| {
        if windows {
            a.eq_ignore_ascii_case(b)
        } else {
            a == b
        }
    };
    let names: &[&str] = if windows {
        &WINDOWS_SYSTEM_VARIABLES
    } else {
        &LINUX_SYSTEM_VARIABLES
    };
    let missing = names
        .iter()
        .filter(|name| !spec.iter().any(|(own, _)| same(own, name)));
    let system = missing.filter_map(|name| {
        let found = system
            .iter()
            .find(|(key, _)| key.to_str().is_some_and(|key| same(key, name)))?;
        Some((OsString::from(name), found.1.clone()))
    });
    let own = spec
        .iter()
        .map(|(name, value)| (OsString::from(name), OsString::from(value)));
    system.chain(own).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn names(spec: &[(&str, &str)], windows: bool) -> Vec<String> {
        let spec: Vec<_> = spec
            .iter()
            .map(|(name, value)| ((*name).to_owned(), (*value).to_owned()))
            .collect();
        let system = [
            ("SYSTEMROOT", "C:\\Windows"),
            ("Temp", "C:\\t"),
            ("SECRET", "x"),
            ("LD_LIBRARY_PATH", "/lib"),
        ];
        let system = system.map(|(name, value)| (name.into(), value.into()));
        child_environment(&spec, windows, &system)
            .into_iter()
            .map(|(name, value)| format!("{}={}", name.display(), value.display()))
            .collect()
    }

    #[test]
    fn each_system_gets_its_own_variables() {
        assert_eq!(names(&[("A", "1")], false), ["LD_LIBRARY_PATH=/lib", "A=1"]);
        let expected = ["SystemRoot=C:\\Windows", "TEMP=C:\\t", "A=1"];
        assert_eq!(names(&[("A", "1")], true), expected);
    }

    #[test]
    fn the_specs_own_variables_win() {
        let expected = ["SystemRoot=C:\\Windows", "temp=D:\\"];
        assert_eq!(names(&[("temp", "D:\\")], true), expected);
    }
}
