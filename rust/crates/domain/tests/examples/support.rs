//! No counterpart: short ways to write the values of the examples.

use fdash_domain::{
    DomainError, DomainErrorCode, EntryName, JobId, JobLabelItems, NewJob, Operation, PlanId,
    ProviderId, RootId, UserId, VfsPath,
};

pub(crate) fn path(text: &str) -> VfsPath {
    VfsPath::parse_text(text).expect("a valid path")
}

pub(crate) fn paths(texts: &[&str]) -> Vec<VfsPath> {
    texts.iter().map(|text| path(text)).collect()
}

pub(crate) fn texts(paths: &[VfsPath]) -> Vec<String> {
    paths.iter().map(ToString::to_string).collect()
}

pub(crate) fn name(text: &str) -> EntryName {
    EntryName::parse(text).expect("a valid name")
}

pub(crate) fn names(texts: &[&str]) -> Vec<EntryName> {
    texts.iter().map(|text| name(text)).collect()
}

pub(crate) fn job_id(text: &str) -> JobId {
    JobId::parse(text).expect("a valid id")
}

pub(crate) fn plan_id(text: &str) -> PlanId {
    PlanId::parse(text).expect("a valid id")
}

pub(crate) fn provider_id(text: &str) -> ProviderId {
    ProviderId::parse(text).expect("a valid id")
}

pub(crate) fn media() -> RootId {
    RootId::parse("media").expect("a valid id")
}

pub(crate) fn new_job(id: &str, now: i64) -> NewJob {
    NewJob {
        id: job_id(id),
        owner_id: UserId::owner(),
        now,
    }
}

pub(crate) fn items(shown: &[&str], count: usize) -> JobLabelItems {
    JobLabelItems {
        names: names(shown),
        count,
    }
}

pub(crate) fn mkdir(at: &str) -> Operation {
    Operation::Mkdir { path: path(at) }
}

pub(crate) fn delete(at: &str) -> Operation {
    Operation::Delete { path: path(at) }
}

pub(crate) fn copy(from: &str, to: &str) -> Operation {
    Operation::Copy {
        from: path(from),
        to: path(to),
    }
}

pub(crate) fn move_to(from: &str, to: &str) -> Operation {
    Operation::Move {
        from: path(from),
        to: path(to),
    }
}

pub(crate) fn rename(at: &str, new_name: &str) -> Operation {
    Operation::Rename {
        path: path(at),
        new_name: name(new_name),
    }
}

pub(crate) fn code<T>(result: Result<T, DomainError>) -> Option<DomainErrorCode> {
    result.err().map(|error| error.code)
}

pub(crate) fn message<T>(result: Result<T, DomainError>) -> Option<String> {
    result.err().map(|error| error.message)
}

/// The `reason` in the details of an error.
pub(crate) fn reason(error: &DomainError) -> Option<&str> {
    let details = error.details.as_ref()?;
    details.get("reason")?.as_text()?.as_str()
}
