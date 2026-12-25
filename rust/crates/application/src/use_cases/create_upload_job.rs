//! Creates an upload job, after a look at names that exist and names the root cannot store (ADR-0029).

use std::collections::HashSet;
use std::sync::Arc;

use fdash_domain::{
    DomainError, DomainErrorCode, EntryKind, EntryName, Job, JobId, NameRules, NewJob,
    UploadConflictPolicy, UploadRun, UserIdentity, VfsPath, create_upload_job, upload_folders,
};

use super::upload_file::{check_folder, check_name, too_large};
use crate::ports::{AccessAction, VfsProvider};

/// What creating an upload led to: the job, or the files whose names exist (policy `Ask`).
#[derive(Debug, Clone, PartialEq)]
pub enum CreateUploadOutcome {
    Started(Box<Job>),
    /// Indexes in `files` of the files whose names exist; nothing was created.
    Exists(Vec<usize>),
}

use_case! {
    /// Starts an upload as one job (owner decision 2026-12-21, ADR-0029): the files and folders of one
    /// user action into `target`. Before anything is written it checks access, the size limit and the
    /// names: a name the target root cannot store is `INVALID_NAME` (G45), a folder whose name a file
    /// takes is `ALREADY_EXISTS`; with policy `Ask` existing file names are answered as `Exists`, so
    /// the client asks the user before any byte moves (and starts again with `Overwrite` or `Rename`,
    /// or without those files). Then the folders are created and the job starts; its files come with
    /// `SendUploadFile`.
    CreateUploadJob
}

impl CreateUploadJob {
    pub async fn execute(
        &self,
        identity: &UserIdentity,
        run: UploadRun,
    ) -> Result<CreateUploadOutcome, DomainError> {
        let deps = &self.deps;
        let action = AccessAction::Write;
        deps.check_path(identity, action, &run.target).await?;
        let new = NewJob {
            id: JobId::parse(&deps.ids.next())?,
            owner_id: identity.id.clone(),
            now: deps.clock.now(),
        };
        let job = create_upload_job(new, &run)?;
        let limit = deps.limits.max_upload_bytes;
        if let Some(index) = run.files.iter().position(|file| file.size > limit) {
            return Err(too_large(limit, Some(index)));
        }
        let provider = self.writable_folder(&run.target).await?;
        if let Some(rules) = &provider.capabilities().name_rules {
            check_names(&run, rules)?;
        }
        let folders = new_folders(&provider, &run).await?;
        if run.conflict_policy == UploadConflictPolicy::Ask {
            let existing = existing_files(&provider, &run, &folders).await?;
            if !existing.is_empty() {
                return Ok(CreateUploadOutcome::Exists(existing));
            }
        }
        for folder in folders {
            let path = run.target.descendant(folder);
            deps.check_path(identity, action, &path).await?;
            match provider.mkdir(&path, None).await {
                // Made meanwhile by someone else: it is there, which is all the upload needs.
                Err(error) if error.code != DomainErrorCode::AlreadyExists => return Err(error),
                _ => {}
            }
        }
        let started = deps.uploads.start_upload(job, run).await?;
        Ok(CreateUploadOutcome::Started(Box::new(started)))
    }

    async fn writable_folder(&self, target: &VfsPath) -> Result<Arc<dyn VfsProvider>, DomainError> {
        let provider = self.deps.resolver.provider(target).await?;
        if !provider.capabilities().writable {
            let message = "This folder is read-only";
            return Err(DomainError::new(DomainErrorCode::RootReadOnly, message)
                .with_details([("path", target.to_string().into())]));
        }
        check_folder(&provider, target).await?;
        Ok(provider)
    }
}

/// Refuses the first name of the upload the target root cannot store (G45), before anything is created.
/// An upload has no question in a running job (the bytes wait in the browser, ADR-0029), so the client
/// shows the error with the suggested name.
fn check_names(run: &UploadRun, rules: &NameRules) -> Result<(), DomainError> {
    let files = run.files.iter().map(|file| file.path.as_slice());
    let paths = upload_folders(run).into_iter().chain(files);
    for names in paths {
        let mut path = run.target.clone();
        for name in names {
            check_name(&path, name, rules)?;
            path = path.child(name);
        }
    }
    Ok(())
}

/// The folders of the upload that do not exist yet, shallow ones first. Below a new folder nothing
/// exists, so only folders in existing ones are looked at; a folder whose name an item other than a
/// folder takes is `ALREADY_EXISTS`.
async fn new_folders<'a>(
    provider: &Arc<dyn VfsProvider>,
    run: &'a UploadRun,
) -> Result<Vec<&'a [EntryName]>, DomainError> {
    let mut created = Vec::new();
    let mut is_new = HashSet::new();
    for folder in upload_folders(run) {
        let parent = folder.split_last().map(|(_, parent)| parent);
        if !parent.is_some_and(|parent| is_new.contains(parent)) {
            let path = run.target.descendant(folder);
            match provider.stat(&path).await {
                Ok(entry) if entry.kind == EntryKind::Directory => continue,
                Ok(_) => {
                    let message = "An item that is not a folder has this name";
                    return Err(DomainError::new(DomainErrorCode::AlreadyExists, message)
                        .with_details([("path", path.to_string().into())]));
                }
                Err(error) if error.code == DomainErrorCode::NotFound => {}
                Err(error) => return Err(error),
            }
        }
        is_new.insert(folder);
        created.push(folder);
    }
    Ok(created)
}

/// Indexes of the files whose names exist (in folders that exist already).
async fn existing_files(
    provider: &Arc<dyn VfsProvider>,
    run: &UploadRun,
    new_folders: &[&[EntryName]],
) -> Result<Vec<usize>, DomainError> {
    let is_new: HashSet<_> = new_folders.iter().copied().collect();
    let mut existing = Vec::new();
    for (index, file) in run.files.iter().enumerate() {
        let folder = file.path.split_last().map(|(_, folder)| folder);
        if folder.is_some_and(|folder| is_new.contains(folder)) {
            continue;
        }
        match provider.stat(&run.target.descendant(&file.path)).await {
            Ok(_) => existing.push(index),
            Err(error) if error.code == DomainErrorCode::NotFound => {}
            Err(error) => return Err(error),
        }
    }
    Ok(existing)
}
