//! Counterpart of `packages/adapters-node/src/process/child-environment.ts`.

use std::ffi::OsString;

/// Variables every Windows process needs whatever it runs: Winsock, the random number generator and
/// the loader find system libraries through `SystemRoot` and `windir`, and Node falls back to `TEMP`.
/// They describe the OS installation, never the user or a secret.
const WINDOWS_SYSTEM_VARIABLES: [&str; 5] = ["SystemRoot", "SystemDrive", "windir", "TEMP", "TMP"];

/// Makes the executable of the desktop app run as Node, which a plugin process there is. Electron's own `fork`
/// adds it; the app gives it to a native core, and each process hands it on to its children, because a
/// worker starts plugin processes too. Any other program ignores it.
const RUN_AS_NODE: &str = "ELECTRON_RUN_AS_NODE";

/// The environment of a child process: exactly the spec's variables (nothing is inherited, so no
/// secret of the parent leaks into a worker or a plugin), plus [`RUN_AS_NODE`] and on Windows the system
/// variables, taken from `system` (the parent's environment) and matched without regard to case as Windows
/// does. The spec's own variables win.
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
    let names = WINDOWS_SYSTEM_VARIABLES.iter().filter(|_| windows);
    let missing = names
        .chain([&RUN_AS_NODE])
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
        ];
        let system = system.map(|(name, value)| (name.into(), value.into()));
        child_environment(&spec, windows, &system)
            .into_iter()
            .map(|(name, value)| format!("{}={}", name.display(), value.display()))
            .collect()
    }

    #[test]
    fn only_windows_gets_system_variables() {
        assert_eq!(names(&[("A", "1")], false), ["A=1"]);
        let expected = ["SystemRoot=C:\\Windows", "TEMP=C:\\t", "A=1"];
        assert_eq!(names(&[("A", "1")], true), expected);
    }

    #[test]
    fn children_of_the_desktop_app_run_as_node() {
        let system = [("ELECTRON_RUN_AS_NODE".into(), "1".into())];
        for windows in [false, true] {
            let environment = child_environment(&[], windows, &system);
            assert_eq!(environment, system);
        }
    }

    #[test]
    fn the_specs_own_variables_win() {
        let expected = ["SystemRoot=C:\\Windows", "temp=D:\\"];
        assert_eq!(names(&[("temp", "D:\\")], true), expected);
    }
}
