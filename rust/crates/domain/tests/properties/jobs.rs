//! Counterpart of the properties in `job-state-machine.test.ts`.

use std::sync::Arc;

use fdash_domain::{
    DomainError, DomainErrorCode, Job, JobId, JobStatus, NewJob, PlanId, UserId,
    build_create_folder_plan, create_plan_job, transition_job,
};
use proptest::collection::vec;
use proptest::prelude::*;

use crate::strategies::media;

fn queued() -> Job {
    let new = NewJob {
        id: JobId::parse("job-1").expect("a valid id"),
        owner_id: UserId::owner(),
        now: 1_000,
    };
    let name = fdash_domain::EntryName::parse("a").expect("a valid name");
    let plan_id = PlanId::parse("plan-1").expect("a valid id");
    let plan = build_create_folder_plan(plan_id, &media(), &name);
    create_plan_job(new, Arc::new(plan), None)
}

fn any_status() -> impl Strategy<Value = JobStatus> {
    prop::sample::select(JobStatus::ALL)
}

fn failure() -> DomainError {
    DomainError::new(DomainErrorCode::IoError, "The disk is gone")
}

proptest! {
    #[test]
    fn a_transition_is_accepted_when_the_table_allows_it(from in any_status(), to in any_status()) {
        let job = Job { status: from, ..queued() };
        match transition_job(&job, to, 2_000, Some(failure())) {
            Ok(next) => prop_assert!(from.can_become(to) && next.status == to),
            Err(error) => {
                prop_assert!(!from.can_become(to));
                prop_assert_eq!(error.code, DomainErrorCode::InvalidTransition);
            }
        }
    }

    #[test]
    fn a_walk_visits_allowed_statuses_and_stops_at_a_terminal_one(
        attempts in vec(any_status(), 0..=30),
    ) {
        let mut job = queued();
        for (to, now) in attempts.into_iter().zip(1_001..) {
            if let Ok(next) = transition_job(&job, to, now, Some(failure())) {
                prop_assert!(job.status.next().contains(&to));
                job = next;
            }
            prop_assert_eq!(job.status.is_terminal(), job.finished_at.is_some());
        }
        if let (Some(started), Some(finished)) = (job.started_at, job.finished_at) {
            prop_assert!(started <= finished);
        }
    }
}
