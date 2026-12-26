//! What the process reads from its environment variables, and where the parts of the installation are.

use std::ffi::{OsStr, OsString};
use std::path::{Path, PathBuf};
use std::{env, io, path};

/// The variable that names the Node executable, also for a job worker.
pub(crate) const NODE_VARIABLE: &str = "FDASH_NODE";

/// The environment variables of the process, read once at startup. `fdash.toml` can be overridden by
/// more of them, which its loader reads.
#[derive(Debug, Clone)]
pub struct Environment(Vec<(OsString, OsString)>);

/// Where the parts of the installation are.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Installation {
    /// `FDASH_CONFIG`, else `/config/fdash.toml`. The state is kept beside it.
    pub config_file: PathBuf,
    /// The application folder, with `apps/` and `plugins/`; plugin hosts may read it. `FDASH_APP_DIR`,
    /// else the folder of the executable.
    pub app_dir: PathBuf,
    /// `FDASH_BUILTIN_PLUGINS_DIR`, else `plugins` in the application folder.
    pub builtin_plugins_dir: PathBuf,
    /// `FDASH_PLUGIN_HOST_ENTRY`, else `apps/plugin-host/dist/main.js` in the application folder.
    pub plugin_host_entry: PathBuf,
    /// The Node executable that runs plugin hosts and sandboxes: `FDASH_NODE`, else `node`. A name alone
    /// is looked up in `PATH` here, because a job worker, which starts sandboxes, gets no `PATH`.
    pub node: PathBuf,
    /// This executable, which also runs WebAssembly plugins (ADR-0042).
    pub executable: PathBuf,
    /// What runs a job: this executable, which is its own worker. `FDASH_WORKER_ENTRY` names another
    /// one (the disk tests do).
    pub worker: PathBuf,
    /// `FDASH_WEB_DIR`: the built web app; without it the server answers only the API.
    pub web_dir: Option<PathBuf>,
    /// `FDASH_VERSION`, else `dev`.
    pub version: String,
}

impl Installation {
    /// The folder of the configuration, where the state files, the job database and the caches live.
    pub(crate) fn state_dir(&self) -> &Path {
        self.config_file.parent().unwrap_or(Path::new("."))
    }
}

impl Environment {
    pub fn new(variables: impl IntoIterator<Item = (OsString, OsString)>) -> Self {
        Self(variables.into_iter().collect())
    }

    pub(crate) fn get(&self, name: &str) -> Option<&OsStr> {
        let same = |key: &OsStr| {
            if cfg!(windows) {
                key.eq_ignore_ascii_case(name)
            } else {
                key == name
            }
        };
        let found = self.0.iter().find(|(key, _)| same(key));
        found.map(|(_, value)| value.as_os_str())
    }

    /// A variable as text; what is not Unicode in it is replaced.
    pub(crate) fn text(&self, name: &str) -> Option<String> {
        Some(self.get(name)?.to_string_lossy().into_owned())
    }

    /// All of them, for the launcher of child processes, which hands on those of the system.
    pub(crate) fn variables(&self) -> &[(OsString, OsString)] {
        &self.0
    }

    /// What the core of the desktop app may see: of fdash's own variables only the log level. Roots and
    /// everything else are the file's, and where things are the app says.
    pub(crate) fn for_desktop(&self) -> Self {
        let is_kept = |name: &OsStr| {
            let name = name.to_string_lossy().to_ascii_uppercase();
            !name.starts_with("FDASH_") || name == "FDASH_LOG_LEVEL"
        };
        let kept = self.0.iter().filter(|(name, _)| is_kept(name));
        Self(kept.cloned().collect())
    }

    /// Whether answers are checked against the contracts before they leave: in debug builds, or with
    /// `FDASH_VALIDATE_RESPONSES=1`.
    pub(crate) fn validates_responses(&self) -> bool {
        cfg!(debug_assertions)
            || self
                .get("FDASH_VALIDATE_RESPONSES")
                .is_some_and(|value| value == "1")
    }

    /// The name of the machine, for the log.
    pub(crate) fn host_name(&self) -> Option<String> {
        if let Some(name) = self.get("COMPUTERNAME").filter(|_| cfg!(windows)) {
            return Some(name.to_string_lossy().into_owned());
        }
        #[expect(clippy::disallowed_methods, reason = "startup reads it, once")]
        let name = std::fs::read_to_string("/proc/sys/kernel/hostname").ok()?;
        Some(name.trim().to_owned())
    }

    /// The Node executable: a path as it is given, a name as the system would find it.
    pub(crate) fn node(&self) -> PathBuf {
        let given = Path::new(self.get(NODE_VARIABLE).unwrap_or(OsStr::new("node")));
        if given.components().count() > 1 {
            return path::absolute(given).unwrap_or_else(|_| given.to_owned());
        }
        let folders = self.get("PATH").map(env::split_paths);
        let mut candidates = folders.into_iter().flatten().map(|folder| {
            folder
                .join(given)
                .with_extension(env::consts::EXE_EXTENSION)
        });
        // Without it only plugins do not work, and each says so.
        candidates
            .find(|candidate| candidate.is_file())
            .unwrap_or_else(|| given.to_owned())
    }

    /// Reads where the installation is. Relative paths start in the working folder.
    pub fn installation(&self) -> io::Result<Installation> {
        self.installation_of(env::current_exe()?)
    }

    fn installation_of(&self, executable: PathBuf) -> io::Result<Installation> {
        let given = |name: &str| self.get(name).map(path::absolute).transpose();
        let beside = executable.parent().unwrap_or(Path::new("."));
        let app_dir = given("FDASH_APP_DIR")?.unwrap_or_else(|| beside.to_owned());
        let or_in_app = |name: &str, part: &str| {
            let given = given(name)?;
            Ok::<_, io::Error>(given.unwrap_or_else(|| app_dir.join(part)))
        };
        let version = self.get("FDASH_VERSION").unwrap_or(OsStr::new("dev"));
        Ok(Installation {
            config_file: match given("FDASH_CONFIG")? {
                Some(file) => file,
                None => path::absolute("/config/fdash.toml")?,
            },
            builtin_plugins_dir: or_in_app("FDASH_BUILTIN_PLUGINS_DIR", "plugins")?,
            plugin_host_entry: or_in_app(
                "FDASH_PLUGIN_HOST_ENTRY",
                "apps/plugin-host/dist/main.js",
            )?,
            node: self.node(),
            web_dir: given("FDASH_WEB_DIR")?,
            version: version.to_string_lossy().into_owned(),
            app_dir,
            worker: given("FDASH_WORKER_ENTRY")?.unwrap_or_else(|| executable.clone()),
            executable,
        })
    }
}

#[cfg(test)]
mod tests {
    use std::env::consts::EXE_EXTENSION;
    use std::env::join_paths;
    use std::path::{Path, absolute};

    use super::Environment;

    fn environment(variables: &[(&str, &str)]) -> Environment {
        Environment::new(
            variables
                .iter()
                .map(|(name, value)| (name.into(), value.into())),
        )
    }

    #[test]
    fn finds_the_installation_beside_the_executable() {
        let app = absolute("/app").unwrap();
        let installation = environment(&[]).installation_of(app.join("fdash-server"));
        let installation = installation.unwrap();
        assert_eq!(installation.app_dir, app);
        assert_eq!(installation.builtin_plugins_dir, app.join("plugins"));
        let host = app.join("apps/plugin-host/dist/main.js");
        assert_eq!(installation.plugin_host_entry, host);
        assert_eq!(
            installation.config_file,
            absolute("/config/fdash.toml").unwrap()
        );
        assert_eq!(
            (installation.node, installation.web_dir),
            ("node".into(), None)
        );
        assert_eq!(installation.version, "dev");
        assert_eq!(installation.worker, app.join("fdash-server"));
    }

    #[test]
    fn takes_what_the_environment_says_from_the_working_folder() {
        let variables = [
            ("FDASH_APP_DIR", "repo"),
            ("FDASH_PLUGIN_HOST_ENTRY", "host.js"),
            ("FDASH_CONFIG", "state/fdash.toml"),
            ("FDASH_NODE", "bin/node"),
            ("FDASH_WORKER_ENTRY", "worker"),
            ("FDASH_WEB_DIR", "web"),
            ("FDASH_VERSION", "1.2.3"),
        ];
        let executable = Path::new("/app/fdash-server").to_owned();
        let installation = environment(&variables).installation_of(executable).unwrap();
        assert_eq!(installation.app_dir, absolute("repo").unwrap());
        assert_eq!(
            installation.builtin_plugins_dir,
            absolute("repo/plugins").unwrap()
        );
        assert_eq!(installation.plugin_host_entry, absolute("host.js").unwrap());
        assert_eq!(
            installation.config_file,
            absolute("state/fdash.toml").unwrap()
        );
        assert_eq!(installation.node, absolute("bin/node").unwrap());
        assert_eq!(installation.worker, absolute("worker").unwrap());
        assert_eq!(installation.web_dir, Some(absolute("web").unwrap()));
        assert_eq!(installation.version, "1.2.3");
    }

    #[test]
    #[expect(clippy::disallowed_methods, reason = "a test writes a file")]
    fn finds_node_in_the_path() {
        let folder = tempfile::tempdir().unwrap();
        let node = folder.path().join("node").with_extension(EXE_EXTENSION);
        std::fs::write(&node, "").unwrap();
        let path = join_paths([Path::new("/none"), folder.path()]).unwrap();
        let environment = Environment::new([("PATH".into(), path)]);
        assert_eq!(environment.node(), node);
    }

    #[test]
    fn leaves_the_desktop_app_only_the_log_level() {
        let given = [
            ("FDASH_LOG_LEVEL", "debug"),
            ("FDASH_ROOTS", "x"),
            ("PATH", "p"),
        ];
        let left = environment(&given).for_desktop();
        let names: Vec<_> = left.variables().iter().map(|(name, _)| name).collect();
        assert_eq!(names, ["FDASH_LOG_LEVEL", "PATH"]);
    }

    #[test]
    fn names_have_no_case_on_windows() {
        let found = environment(&[("Fdash_Node", "n")])
            .get("FDASH_NODE")
            .is_some();
        assert_eq!(found, cfg!(windows));
    }
}
