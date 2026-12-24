//! No counterpart: how the process tests hand a worker the parameters of the disk fixture of Node.

use fdash_adapters::vfs::LocalRoots;

use crate::environment::Environment;

/// The parameters as the query of a URL.
const VARIABLE: &str = "FDASH_TEST_DISK";

/// What a test wants the disks to do; nothing in a worker built without the feature `disk-faults`.
#[derive(Debug)]
pub(super) struct DiskFaults {
    #[cfg(feature = "disk-faults")]
    given: Option<std::sync::Arc<fdash_adapters::vfs::DiskFaults>>,
}

#[cfg(feature = "disk-faults")]
impl DiskFaults {
    pub(super) fn asked_for(environment: &Environment) -> Result<Self, String> {
        let query = environment.get(VARIABLE).map(|query| {
            let query = query.to_str().ok_or("The disk fault is not text")?;
            let parameters = url::form_urlencoded::parse(query.as_bytes()).into_owned();
            fdash_adapters::vfs::DiskFaults::new(parameters)
        });
        let given = query.transpose()?.map(std::sync::Arc::new);
        Ok(Self { given })
    }

    pub(super) fn on(&self, roots: LocalRoots) -> LocalRoots {
        match &self.given {
            Some(faults) => roots.with_faults(faults),
            None => roots,
        }
    }
}

#[cfg(not(feature = "disk-faults"))]
impl DiskFaults {
    /// Refuses a test that needs them: it would pass without testing anything.
    pub(super) fn asked_for(environment: &Environment) -> Result<Self, String> {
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
    use super::{DiskFaults, VARIABLE};
    use crate::environment::Environment;

    fn asked_for(query: &str) -> Result<DiskFaults, String> {
        DiskFaults::asked_for(&Environment::new([(VARIABLE.into(), query.into())]))
    }

    #[test]
    fn only_a_worker_of_the_tests_takes_faults() {
        assert!(DiskFaults::asked_for(&Environment::new([])).is_ok());
        assert_eq!(
            asked_for("apart=%2Fother").is_ok(),
            cfg!(feature = "disk-faults")
        );
        assert!(asked_for("disk=unknown").is_err());
    }
}
