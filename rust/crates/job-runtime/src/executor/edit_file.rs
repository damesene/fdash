//! The edit of an existing file (ADR-0049): checked, written beside it as a whole, and put in its place.

use fdash_application::ports::{FileReplacement, NewTime, OriginalFile};
use fdash_domain::{
    DomainError, DomainErrorCode, FileEdit, IntendedStep, StepIntent, StepRef, VfsPath,
};
use fdash_json::Json;

use super::earlier_attempts::Begun;
use super::edit_content::{is_expected, is_whole, write_pieces};
use super::execution_state::{ExecutionState, SkipReason, StartedStep, StepPaths};
use super::item_steps::invalid_target;
use super::simple_operations::new_file;

const FORBIDDEN: &str = "the filesystem does not allow it";

/// What becomes of the file.
#[derive(Debug)]
enum Edited {
    Now,
    /// By an earlier attempt that could not report it.
    Before,
    /// It stays as it is, and the user was told.
    LeftAlone,
}

/// What an earlier attempt did to the file.
#[derive(Debug)]
enum EarlierAttempt {
    ChangedNothing,
    Finished,
    Unknown,
}

impl ExecutionState<'_> {
    /// Does an edit. A file that is not the expected one, is held by a program, or cannot be written by this
    /// user stays as it is with a warning, and the job goes on: the others of a plan do not depend on it.
    /// A full or broken disk ends the job. In every case the file at the path is whole: the old one or the
    /// new one.
    pub(super) fn edit_file(&mut self, index: usize, edit: &FileEdit) -> Result<(), DomainError> {
        let step_ref = StepRef::new(index, &[]);
        let path = &edit.path;
        let started = self.start_step(index, &step_ref, Some(path), Some(path));
        let edited = match self.edit_or_refuse(&started, &step_ref, edit) {
            Err(error) if concerns_only_the_file(&error) => {
                self.leave_file(reason_of(&error), &edit.path);
                Ok(Edited::LeftAlone)
            }
            edited => edited,
        };
        let paths = StepPaths::only_target(&edit.path);
        match edited {
            Ok(Edited::Now) => self.finish_step(&started, paths, edit.new_size()),
            Ok(Edited::Before) => {
                self.progress.add_bytes(edit.new_size());
                self.finish_step(&started, paths, edit.new_size());
            }
            Ok(Edited::LeftAlone) => {
                self.skip_step(&started, paths, SkipReason::Kept);
                self.progress.add_items(1);
            }
            Err(error) => {
                self.fail_step(&started, paths, &error);
                return Err(error);
            }
        }
        Ok(())
    }

    fn edit_or_refuse(
        &mut self,
        started: &StartedStep,
        step_ref: &StepRef,
        edit: &FileEdit,
    ) -> Result<Edited, DomainError> {
        let path = &edit.path;
        let (file, was) = match self.open_to_edit(step_ref, edit) {
            // The file cannot be looked at, and the earlier attempt may have replaced it.
            Err(error)
                if concerns_only_the_file(&error) && self.begun_before(step_ref).is_some() =>
            {
                self.leave_unknown(&format!(": {}", reason_of(&error)), path);
                return Ok(Edited::LeftAlone);
            }
            opened => opened?,
        };
        match was {
            EarlierAttempt::Finished => return Ok(Edited::Before),
            EarlierAttempt::Unknown => {
                self.leave_unknown("", path);
                return Ok(Edited::LeftAlone);
            }
            EarlierAttempt::ChangedNothing => {}
        }
        if !is_expected(self, &*file, &edit.expected)? {
            self.leave_file("it is not the file the plan was made for any more", path);
            return Ok(Edited::LeftAlone);
        }
        if let Some(reason) = refusal(edit, file.original()) {
            self.leave_file(reason, path);
            return Ok(Edited::LeftAlone);
        }
        // Says itself why.
        if self.must_keep(path) {
            return Ok(Edited::LeftAlone);
        }
        self.write_edit(started, step_ref, edit, file)?;
        Ok(Edited::Now)
    }

    /// Holds the file and finds out what an earlier attempt did to it.
    fn open_to_edit(
        &self,
        step_ref: &StepRef,
        edit: &FileEdit,
    ) -> Result<(Box<dyn FileReplacement>, EarlierAttempt), DomainError> {
        let path = &edit.path;
        let file = self.provider(path)?.open_to_replace(path)?;
        let was = match self.begun_before(step_ref) {
            Some(begun) => self.state_after(&*file, edit, begun)?,
            None => EarlierAttempt::ChangedNothing,
        };
        Ok((file, was))
    }

    /// What an earlier attempt that recorded the step did to the file. The checksum of the whole new file
    /// was recorded before that took the name, so it tells for certain whether it did; size, time and the
    /// checked parts do not, because the new file may have those of the old one. Anything else is the old
    /// file only if nothing says that it is another one: a program may have changed the new file since.
    fn state_after(
        &self,
        file: &dyn FileReplacement,
        edit: &FileEdit,
        begun: Begun<'_>,
    ) -> Result<EarlierAttempt, DomainError> {
        // A record that cannot be read any more says nothing.
        let Some(marks) = &begun.intent.edit else {
            return Ok(EarlierAttempt::Unknown);
        };
        if is_whole(self, file, edit.new_size(), marks.result)? {
            return Ok(EarlierAttempt::Finished);
        }
        let now = self.stat(&edit.path)?;
        Ok(if marks.old.may_be_other_item(&now) {
            EarlierAttempt::Unknown
        } else {
            EarlierAttempt::ChangedNothing
        })
    }

    fn write_edit(
        &mut self,
        started: &StartedStep,
        step_ref: &StepRef,
        edit: &FileEdit,
        file: Box<dyn FileReplacement>,
    ) -> Result<(), DomainError> {
        let path = &edit.path;
        let now = self.input.clock.now();
        let (time, mtime_ms) = if edit.keep_time {
            (NewTime::Keep, file.original().mtime_ms)
        } else {
            (NewTime::At(now), now)
        };
        let old = self.stat(path)?;
        let partial = started.partial.as_ref();
        let partial = partial.ok_or_else(|| invalid_target(path))?;
        let new = self.make_new_version(file, partial, time, |state, file| {
            write_pieces(state, file, edit)
        })?;
        // Only now is it known what the new file is, and until now nothing happened to the old one.
        let result = new_file(path, Some(edit.new_size()), mtime_ms);
        self.intend_for_certain(IntendedStep {
            operation_index: started.operation_index,
            step_ref: step_ref.clone(),
            source: path.clone(),
            target: path.clone(),
            intent: StepIntent::of_edit(&result, &old, new.sha256, now),
        })?;
        self.put_new_version(new, path)
    }

    /// It must not say that the file was not changed: an earlier attempt may have done it.
    fn leave_unknown(&mut self, why: &str, path: &VfsPath) {
        let message = format!(
            "Left as it is, because the job was interrupted and it cannot be told whether it changed the file{why}"
        );
        self.warn(&message, path);
    }

    fn leave_file(&mut self, reason: &str, path: &VfsPath) {
        self.warn(&format!("Not changed, because {reason}"), path);
    }
}

fn refusal(edit: &FileEdit, original: OriginalFile) -> Option<&'static str> {
    if original.is_read_only {
        Some("it is read-only")
    } else if !original.may_write {
        Some(FORBIDDEN)
    } else if edit.is_left_out(original.links) {
        Some("it has other names (hard links), which would keep the old content")
    } else {
        None
    }
}

/// Whether the error says something about this one file, and not about the disk or the job.
fn concerns_only_the_file(error: &DomainError) -> bool {
    use DomainErrorCode as Code;
    match error.code {
        Code::NotFound
        | Code::NotADirectory
        | Code::PermissionDenied
        | Code::ValidationError
        | Code::Unsupported
        | Code::OutsideRoot => true,
        Code::IoError => {
            let reason = io_reason(error);
            matches!(reason, Some("changed" | "EBUSY" | "ETXTBSY" | "loop"))
        }
        _ => false,
    }
}

fn io_reason(error: &DomainError) -> Option<&str> {
    match error.details.as_ref()?.get("reason")? {
        Json::Text(reason) => reason.as_str(),
        _ => None,
    }
}

fn reason_of(error: &DomainError) -> &'static str {
    match error.code {
        DomainErrorCode::NotFound | DomainErrorCode::NotADirectory => "it is not there any more",
        DomainErrorCode::PermissionDenied => FORBIDDEN,
        DomainErrorCode::ValidationError => "it is a link or no file",
        DomainErrorCode::Unsupported => {
            "the system keeps it in a special way (encrypted, or not on this disk)"
        }
        DomainErrorCode::OutsideRoot => "its path leads outside the root",
        _ if io_reason(error) == Some("changed") => {
            "it, or a file it takes something from, was changed or is gone"
        }
        _ => "another program uses it",
    }
}
