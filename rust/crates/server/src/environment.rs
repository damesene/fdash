//! Counterpart of what `apps/server/src/main.ts` reads from `process.env`.

use std::ffi::{OsStr, OsString};
use std::path::{Path, PathBuf};
use std::{env, io, path};

/// The environment variables of the process, read once at startup. `fdash.yaml` can be overridden by
/// more of them, which its loader reads.
#[derive(Debug, Clone)]
pub struct Environment(Vec<(OsString, OsString)>);

/// Where the parts of the installation are.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Installation {
    /// `FDASH_CONFIG`, else `/config/fdash.yaml`. The state is kept beside it.
    pub config_file: PathBuf,
    /// The application folder, with `apps/` and `plugins/`; plugin hosts may read it. `FDASH_APP_DIR`,
    /// else the folder of the executable.
    pub app_dir: PathBuf,
    /// `FDASH_BUILTIN_PLUGINS_DIR`, else `plugins` in the application folder.
    pub builtin_plugins_dir: PathBuf,
    /// `FDASH_PLUGIN_HOST_ENTRY`, else `apps/plugin-host/dist/main.js` in the application folder.
    pub plugin_host_entry: PathBuf,
    /// The Node executable that runs plugin hosts: `FDASH_NODE`, else `node` from the path.
    pub node: OsString,
    /// This executable, which is its own worker.
    pub worker: PathBuf,
    /// `FDASH_WEB_DIR`: the built web app; without it the server answers only the API.
    pub web_dir: Option<PathBuf>,
    /// `FDASH_VERSION`, else `dev`.
    pub version: String,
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

    pub(crate) fn variables(&self) -> &[(OsString, OsString)] {
        &self.0
    }

    /// The Node executable that runs plugins: `FDASH_NODE`, else `node` from the path.
    pub(crate) fn node(&self) -> OsString {
        let given = self.get("FDASH_NODE");
        given.unwrap_or(OsStr::new("node")).to_owned()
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
                None => path::absolute("/config/fdash.yaml")?,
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
            worker: executable,
        })
    }
}

#[cfg(test)]
mod tests {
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
            absolute("/config/fdash.yaml").unwrap()
        );
        assert_eq!(
            (installation.node.to_str(), installation.web_dir),
            (Some("node"), None)
        );
        assert_eq!(installation.version, "dev");
        assert_eq!(installation.worker, app.join("fdash-server"));
    }

    #[test]
    fn takes_what_the_environment_says_from_the_working_folder() {
        let variables = [
            ("FDASH_APP_DIR", "repo"),
            ("FDASH_PLUGIN_HOST_ENTRY", "host.js"),
            ("FDASH_CONFIG", "state/fdash.yaml"),
            ("FDASH_NODE", "/usr/bin/node"),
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
            absolute("state/fdash.yaml").unwrap()
        );
        assert_eq!(installation.node, "/usr/bin/node");
        assert_eq!(installation.web_dir, Some(absolute("web").unwrap()));
        assert_eq!(installation.version, "1.2.3");
    }

    #[test]
    fn names_have_no_case_on_windows() {
        let found = environment(&[("Fdash_Node", "n")])
            .get("FDASH_NODE")
            .is_some();
        assert_eq!(found, cfg!(windows));
    }
}
