//! Counterpart of `PROBES` in `access.test.ts`: one request to each use case. That each is a
//! `BoxFuture` also proves that a transport can run every use case on any thread.

use fdash_application::ports::CancelSource;
use fdash_application::testing::test_path;
use fdash_application::use_cases::*;
use fdash_application::{Answer, JobAnswer, RestartMode, UserSettingsPatch};
use fdash_domain::{
    ClipboardMode, ConflictPolicy, ConflictResolution, DomainError, DomainErrorCode, PlanId,
    UploadConflictPolicy, UploadFileSpec, UploadRun, UserIdentity,
};
use fdash_json::Json;
use futures_util::FutureExt as _;
use futures_util::future::BoxFuture;

use super::access_seeds::{
    DOWNLOAD, DRAFT, FAILED, FILE, FINISHED, INTERRUPTED, OUT, PACK, PLAN, PLUGIN, RUNNING, UPLOAD,
};
use super::support::{bytes, job_id, name};

/// What a use case let its caller see.
#[derive(Debug)]
pub(crate) enum Seen {
    Refused(DomainError),
    /// An answer with nothing in it.
    Nothing,
    Allowed,
    /// The use case with this name has no body yet.
    NotPorted(String),
}

impl Seen {
    pub(crate) fn of<T>(result: Result<T, DomainError>) -> Self {
        Self::count(result, |_| 1)
    }

    pub(crate) fn count<T>(
        result: Result<T, DomainError>,
        count: impl FnOnce(&T) -> usize,
    ) -> Self {
        match result {
            Ok(shown) if count(&shown) == 0 => Self::Nothing,
            Ok(_) => Self::Allowed,
            Err(error) => match error.message.strip_suffix(" is not ported yet") {
                Some(name) => Self::NotPorted(name.to_owned()),
                None => Self::Refused(error),
            },
        }
    }
}

pub(crate) trait Probe {
    fn probe<'a>(&'a self, owner: &'a UserIdentity) -> BoxFuture<'a, Seen>;
}

macro_rules! probe {
    ($use_case:ty, |$it:ident, $owner:ident| $request:expr) => {
        impl Probe for $use_case {
            fn probe<'a>(&'a self, $owner: &'a UserIdentity) -> BoxFuture<'a, Seen> {
                let $it = self;
                async move { $request }.boxed()
            }
        }
    };
}

pub(crate) use probe;

fn plan_id() -> PlanId {
    PlanId::parse(PLAN).unwrap()
}

probe!(ListRoots, |it, owner| {
    Seen::count(Ok(it.execute(owner).await), Vec::len)
});
probe!(GetRoot, |it, owner| Seen::of(
    it.execute(owner, &test_path(FILE)).await
));
probe!(ListMountProviders, |it, owner| Seen::of(
    it.execute(owner, &test_path(FILE)).await
));
probe!(OpenMount, |it, owner| {
    match it.execute(owner, &test_path(FILE), None).await {
        // No plugin of the probe opens a text file: refused, but not by the policy.
        Err(error) if error.code == DomainErrorCode::Unsupported => Seen::Allowed,
        opened => Seen::of(opened),
    }
});
probe!(ListDirectory, |it, owner| {
    let options = ListDirectoryOptions {
        show_hidden: true,
        ..ListDirectoryOptions::default()
    };
    Seen::of(it.execute(owner, &test_path("/media"), options).await)
});
probe!(StatEntry, |it, owner| Seen::of(
    it.execute(owner, &test_path(FILE)).await
));
probe!(ReadContent, |it, owner| {
    Seen::of(it.execute(owner, &test_path(FILE), &|_| Ok(None)).await)
});
probe!(GetSettings, |it, owner| Seen::of(it.execute(owner).await));
probe!(UpdateSettings, |it, owner| {
    let patch = UserSettingsPatch {
        show_hidden: Some(true),
        ..UserSettingsPatch::default()
    };
    Seen::of(it.execute(owner, &patch, 0).await)
});
probe!(GetUserData, |it, owner| Seen::of(
    it.execute(owner, "notes").await
));
probe!(SaveUserDocument, |it, owner| {
    let value = Json::List(vec!["note".into()]);
    Seen::of(it.execute(owner, "notes", value, 0).await)
});
probe!(SaveUserDataItem, |it, owner| {
    Seen::of(it.execute(owner, "sets", "new", 1.into(), None).await)
});
probe!(DeleteUserDataItem, |it, owner| {
    Seen::of(it.execute(owner, "sets", "kept", 1).await)
});
probe!(PreparePlan, |it, owner| {
    let paths = vec![test_path(FILE)];
    Seen::of(it.execute(owner, PlanRequest::Delete { paths }).await)
});
probe!(GetPlan, |it, owner| Seen::of(
    it.execute(owner, &plan_id()).await
));
probe!(DiscardPlan, |it, owner| Seen::of(
    it.execute(owner, &plan_id()).await
));
probe!(SubmitPlan, |it, owner| Seen::of(
    it.execute(owner, &plan_id(), &[]).await
));
probe!(ListJobs, |it, owner| Seen::count(
    it.execute(owner, None).await,
    Vec::len
));
probe!(GetJob, |it, owner| Seen::of(
    it.execute(owner, &job_id(RUNNING)).await
));
probe!(CancelJob, |it, owner| Seen::of(
    it.execute(owner, &job_id(RUNNING)).await
));
probe!(AnswerJob, |it, owner| {
    let answer = JobAnswer {
        question_id: "q".to_owned(),
        answer: Answer::Conflict {
            resolution: ConflictResolution::Skip,
            apply_to_all: false,
        },
    };
    Seen::of(it.execute(owner, &job_id(RUNNING), answer).await)
});
probe!(ResumeJob, |it, owner| Seen::of(
    it.execute(owner, &job_id(INTERRUPTED)).await
));
probe!(RetryJob, |it, owner| Seen::of(
    it.execute(owner, &job_id(FAILED)).await
));
probe!(DiscardJob, |it, owner| Seen::of(
    it.execute(owner, &job_id(FINISHED)).await
));
probe!(ClearFinishedJobs, |it, owner| Seen::count(
    it.execute(owner).await,
    |removed| *removed
));
probe!(CreateDraft, |it, owner| {
    let sources = vec![test_path(FILE)];
    Seen::of(it.execute(owner, ClipboardMode::Copy, sources).await)
});
probe!(AddToDraft, |it, owner| {
    Seen::of(
        it.execute(owner, &job_id(DRAFT), vec![test_path(FILE)])
            .await,
    )
});
probe!(PasteDraft, |it, owner| {
    let (id, target, policy) = (job_id(DRAFT), test_path(OUT), ConflictPolicy::Skip);
    Seen::of(it.execute(owner, &id, &target, policy).await)
});
probe!(StartDraft, |it, owner| {
    Seen::of(
        it.execute(owner, &job_id(DRAFT), &test_path(OUT), None)
            .await,
    )
});
probe!(UploadFile, |it, owner| {
    let request = UploadRequest {
        dir: test_path("/media"),
        name: name("u.txt"),
        data: bytes(&["u"]),
        conflict: UploadConflict::Fail,
        signal: None,
        expected_bytes: None,
    };
    Seen::of(it.execute(owner, request).await)
});
probe!(CreateUploadJob, |it, owner| {
    let path = vec![name("u.txt")];
    let run = UploadRun {
        target: test_path(OUT),
        files: vec![UploadFileSpec { path, size: 1 }],
        folders: Vec::new(),
        conflict_policy: UploadConflictPolicy::Ask,
    };
    Seen::of(it.execute(owner, run).await)
});
probe!(SendUploadFile, |it, owner| {
    let (id, data, request) = (job_id(UPLOAD), bytes(&["u"]), CancelSource::new());
    let sent = it.execute(owner, &id, 0, data, request.signal(), None);
    Seen::of(sent.await)
});
probe!(CreateDownloadJob, |it, owner| {
    let request = DownloadRequest {
        sources: vec![test_path(FILE)],
        plugin_id: PLUGIN.to_owned(),
        operation_id: PACK.to_owned(),
    };
    Seen::of(it.execute(owner, request).await)
});
probe!(OpenDownload, |it, owner| Seen::of(
    it.execute(owner, &job_id(DOWNLOAD)).await
));
probe!(GetRestartState, |it, owner| Seen::of(
    it.execute(owner).await
));
probe!(RequestRestart, |it, owner| {
    Seen::of(it.execute(owner, RestartMode::AfterJobs).await)
});
probe!(CancelRestart, |it, owner| Seen::of(it.execute(owner).await));
