//! Counterpart of `sqlite-database.perf.test.ts`, through the repository that jobs use. `pnpm test:perf`
//! runs it, after everything else and alone.

use std::time::{Duration, Instant};

use fdash_application::ports::JobRepository as _;
use fdash_domain::{JobStep, JobStepStatus, StepRef};

use crate::job_database::{JobDatabase, id, name, path, plan_job};
use crate::run;

/// In quiet 74 ms on Linux and 88 ms on Windows, about 4 µs a step. A transaction for each step instead
/// of one for a batch takes 1.5 s and more. The Node test wrote a smaller table made for it (27 to 31 ms).
const MAX_RECORDING: Duration = Duration::from_secs(1);
const STEPS: u64 = 20_000;
/// As many as a job reports at once.
const BATCH: usize = 500;

fn step(seq: u64) -> JobStep {
    let file = name(&format!("file-{seq}"));
    JobStep {
        seq,
        operation_index: 0,
        step_ref: StepRef::new(0, &[name("dir"), file.clone()]),
        source: Some(path("/media/dir").child(&file)),
        target: Some(path("/backup/dir").child(&file)),
        status: JobStepStatus::Done,
        bytes: 4096,
        error_code: None,
    }
}

#[test]
#[ignore = "a timing test: `pnpm test:perf` runs it alone"]
fn records_20_000_steps_in_batches_of_500_quickly_enough_for_progress_reporting() {
    let steps: Vec<JobStep> = (0..STEPS).map(step).collect();
    run(async {
        let db = JobDatabase::new();
        db.jobs.save(&plan_job("j1")).await.unwrap();
        let begin = Instant::now();
        for batch in steps.chunks(BATCH) {
            db.jobs.save_steps(&id("j1"), batch).await.unwrap();
        }
        let time = begin.elapsed();
        assert_eq!(db.jobs.steps(&id("j1")).await.unwrap(), steps);
        eprintln!("20,000 steps in 40 batches: {time:.1?}");
        assert!(time < MAX_RECORDING, "{time:.1?}");
    });
}
