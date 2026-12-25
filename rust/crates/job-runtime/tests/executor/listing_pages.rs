//! Counterpart of `packages/job-runtime/src/executor/listing-pages.test.ts`.

use std::sync::Arc;
use std::sync::atomic::{AtomicUsize, Ordering};

use fdash_application::ports::CancelSource;
use fdash_domain::DomainErrorCode;
use fdash_job_runtime::executor::ExecutionStatus;

use crate::support::{Call, Env, RunOptions, When, copy, delete, run_plan};

/// The folder `docs` of five files in a root that lists in pages of `page_size` entries.
fn env(page_size: usize) -> Env {
    let env = Env::with(1_000, |media| media.with_page_size(page_size), |vfs| vfs);
    for index in 0..5 {
        let content = index.to_string();
        env.media.seed_file(&format!("/docs/f{index}"), content);
    }
    env
}

#[test]
fn copies_and_deletes_every_entry_of_a_folder() {
    let env = env(2);
    let plan = vec![copy("/media/docs", "/backup/copy"), delete("/media/docs")];
    let run = run_plan(&env, plan, RunOptions::default());
    assert!(run.succeeded(), "{:?}", run.outcome);
    assert_eq!(env.backup.read_text("/copy/f4").as_deref(), Some("4"));
    assert_eq!(env.media.read_text("/docs/f4"), None);
}

#[test]
fn fails_when_a_cursor_repeats_before_anything_is_written() {
    // Pages of nothing: each one leads to itself.
    let env = env(0);
    let plan = vec![copy("/media/docs", "/backup/copy")];
    let run = run_plan(&env, plan, RunOptions::default());
    assert_eq!(run.failure(), Some(DomainErrorCode::PluginError));
    assert_eq!(run.intended, []);
}

#[test]
fn reads_no_further_page_once_the_job_is_cancelled() {
    for plan in [copy("/media/docs", "/backup/copy"), delete("/media/docs")] {
        let env = env(2);
        let cancel = CancelSource::new();
        let pages = Arc::new(AtomicUsize::new(0));
        let (source, read) = (cancel.clone(), Arc::clone(&pages));
        let hooked = env.hooked(move |moment| {
            if moment.call == Call::List && moment.when == When::After {
                read.fetch_add(1, Ordering::Relaxed);
                source.cancel();
            }
            Ok(())
        });
        let options = RunOptions {
            cancel,
            ..RunOptions::default()
        };
        let run = run_plan(&hooked, vec![plan], options);
        assert_eq!(run.outcome.status, ExecutionStatus::Cancelled);
        assert_eq!(pages.load(Ordering::Relaxed), 1);
        assert_eq!(env.media.read_text("/docs/f0").as_deref(), Some("0"));
        assert!(!env.backup.exists("/copy/f0"));
    }
}
