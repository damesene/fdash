//! No counterpart: jobs on drives whose disk is changed (ADR-0044). Their workers compare the disks.

use fdash_application::ports::JobScheduler as _;
use fdash_application::testing::test_path;
use fdash_domain::{Job, JobStatus, Operation, RootId};

use super::support::{LIMITS, ONE, TestJobs, copy_in, in_status, job};

fn deleting(id: &str) -> Job {
    let path = test_path("/e/DCIM");
    job(id, vec![Operation::Delete { path }])
}

fn disk_1() -> Vec<(RootId, u64)> {
    vec![(RootId::parse("e").unwrap(), 1)]
}

#[test]
fn a_job_that_waits_for_its_turn_is_for_the_disk_it_was_made_with() {
    let test = TestJobs::new(ONE);
    test.roots.put_disk("e", 1);
    let (first, job) = (copy_in("j0", "media"), deleting("j1"));
    test.submit(&[&first, &job]);
    test.roots.put_disk("e", 2);
    test.succeed(&first);
    assert_eq!(test.worker(&job).request.job.disks, disk_1());
}

#[test]
fn a_resumed_job_is_for_the_disk_it_was_made_with() {
    let test = TestJobs::new(LIMITS);
    test.roots.put_disk("e", 2);
    let interrupted = Job {
        disks: disk_1(),
        ..in_status(deleting("j1"), JobStatus::Interrupted)
    };
    test.seed(&[&interrupted]);
    test.run(test.coordinator.resume(&interrupted.id)).unwrap();
    assert_eq!(test.worker(&interrupted).request.job.disks, disk_1());
}

#[test]
fn a_job_on_configured_roots_remembers_no_disk() {
    let test = TestJobs::new(LIMITS);
    let job = copy_in("j1", "media");
    test.submit(&[&job]);
    assert_eq!(test.stored(&job).disks, []);
}
