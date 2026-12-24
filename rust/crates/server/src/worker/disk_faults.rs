//! No counterpart: how the process tests hand a worker the parameters of the disk fixture of Node.

use fdash_adapters::vfs::LocalRoots;
use fdash_domain::JobId;

use crate::environment::Environment;

/// The parameters as the query of a URL.
const VARIABLE: &str = "FDASH_TEST_DISK";
/// The file with them, beside an executable of the tests: a server hands its workers no variables of a
/// test, so the worker of a real server reads them there.
#[cfg(feature = "disk-faults")]
const FILE: &str = "disk";

/// What a test wants the disks to do; nothing in a worker built without the feature `disk-faults`.
#[derive(Debug)]
pub(super) struct DiskFaults {
    #[cfg(feature = "disk-faults")]
    given: Option<std::sync::Arc<fdash_adapters::vfs::DiskFaults>>,
}

#[cfg(feature = "disk-faults")]
impl DiskFaults {
    pub(super) fn asked_for(environment: &Environment, job_id: &JobId) -> Result<Self, String> {
        let query = match environment.get(VARIABLE) {
            Some(query) => Some(
                query
                    .to_str()
                    .ok_or("The disk fault is not text")?
                    .to_owned(),
            ),
            None => query_beside_the_executable()?,
        };
        let given = query.map(|query| {
            let parameters = url::form_urlencoded::parse(query.as_bytes()).into_owned();
            fdash_adapters::vfs::DiskFaults::new(parameters)
        });
        let given = given.transpose()?.map(|faults| {
            let is_cleanup = job_id
                .as_str()
                .starts_with(fdash_adapters::process::CLEANUP_ID);
            std::sync::Arc::new(if is_cleanup {
                faults.without_call_stop()
            } else {
                faults
            })
        });
        Ok(Self { given })
    }

    pub(super) fn on(&self, roots: LocalRoots) -> LocalRoots {
        match &self.given {
            Some(faults) => roots.with_faults(faults),
            None => roots,
        }
    }
}

#[cfg(feature = "disk-faults")]
#[expect(
    clippy::disallowed_methods,
    reason = "a worker of the tests reads it, once at its start"
)]
fn query_beside_the_executable() -> Result<Option<String>, String> {
    let failed = |error: std::io::Error| format!("The disk fault cannot be read: {error}");
    let executable = std::env::current_exe().map_err(failed)?;
    match std::fs::read_to_string(executable.with_file_name(FILE)) {
        Ok(query) => Ok(Some(query)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(failed(error)),
    }
}

#[cfg(not(feature = "disk-faults"))]
impl DiskFaults {
    /// Refuses a test that needs them: it would pass without testing anything.
    pub(super) fn asked_for(environment: &Environment, _job_id: &JobId) -> Result<Self, String> {
        match environment.get(VARIABLE) {
            Some(_) => Err(format!(
                "{VARIABLE} needs a worker built with the feature `disk-faults`"
            )),
            None => Ok(Self {}),
        }
    }

    #[expect(clippy::unused_self, reason = "the same call as with the feature")]
    pub(super) fn on(&self, roots: LocalRoots) -> LocalRoots {
        roots
    }
}

#[cfg(test)]
mod tests {
    use fdash_domain::JobId;

    use super::{DiskFaults, VARIABLE};
    use crate::environment::Environment;

    fn job() -> JobId {
        JobId::parse("job-1").unwrap()
    }

    fn asked_for(query: &str) -> Result<DiskFaults, String> {
        let environment = Environment::new([(VARIABLE.into(), query.into())]);
        DiskFaults::asked_for(&environment, &job())
    }

    #[test]
    fn only_a_worker_of_the_tests_takes_faults() {
        assert!(DiskFaults::asked_for(&Environment::new([]), &job()).is_ok());
        assert_eq!(
            asked_for("apart=%2Fother").is_ok(),
            cfg!(feature = "disk-faults")
        );
        assert!(asked_for("disk=unknown").is_err());
    }
}
