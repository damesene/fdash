//! A worker process says that it is ready and ends with its supervisor.

#![expect(clippy::disallowed_methods, reason = "a test starts processes")]

use fdash_adapters::process::ChildProcessLauncher;
use fdash_application::ports::{ExitStatus, LinkEvent, ProcessLauncher as _, ProcessSpec, Program};
use fdash_contracts::{Contract as _, WorkerToSupervisor};

#[test]
fn a_worker_says_that_it_is_ready_and_ends_when_the_supervisor_disconnects() {
    let launcher = ChildProcessLauncher::new("node".into(), std::env::vars_os().collect());
    let mut worker = launcher
        .spawn(&ProcessSpec {
            program: Program::Executable(env!("CARGO_BIN_EXE_fdash-server").to_owned()),
            args: vec!["--fdash-job=job-1".to_owned()],
            env: Vec::new(),
            same_group: false,
        })
        .expect("it starts");
    let mut next = || worker.events.blocking_recv();
    let Some(LinkEvent::Message(ready, _)) = next() else {
        panic!("a worker begins with a message");
    };
    assert_eq!(
        WorkerToSupervisor::parse(ready),
        Ok(WorkerToSupervisor::Ready)
    );
    worker.process.close();
    assert!(matches!(next(), Some(LinkEvent::Disconnected)));
    let Some(LinkEvent::Exited(status)) = next() else {
        panic!("the process ends");
    };
    assert_eq!(status, ExitStatus::Code(0));
}
