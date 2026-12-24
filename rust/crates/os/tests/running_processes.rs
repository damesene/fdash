//! Counterpart of `process-resident-bytes.test.ts`, and of what the worker pool's tests ask of
//! `process-command-lines.ts`.

use std::ffi::OsString;

use fdash_os::process::{ChildSpec, kill_process_group, resident_bytes, running_processes, spawn};

const MIB: u64 = 1 << 20;

/// This test program, started again as a child that only waits for its killer.
fn waiting_child(program: OsString) -> ChildSpec {
    ChildSpec {
        program,
        args: [
            "--ignored",
            "--exact",
            "waits_until_it_is_killed",
            "--nocapture",
        ]
        .map(OsString::from)
        .to_vec(),
        ..ChildSpec::default()
    }
}

#[test]
#[ignore = "the child of the other tests, not a test"]
fn waits_until_it_is_killed() {
    loop {
        std::thread::park();
    }
}

#[test]
fn a_child_is_listed_with_its_arguments_until_it_is_killed() {
    let program = std::env::current_exe().expect("this program");
    let mut spec = waiting_child(program.into());
    spec.args.push("a \"quoted\" name\\".into());
    let (child, _link) = spawn(&spec).expect("a child");
    let found = running_processes().expect("the processes");
    let listed = found.iter().find(|process| process.pid == child.pid());
    let listed = listed.expect("the child is listed");
    assert_eq!(listed.args.first(), Some(&spec.program));
    assert_eq!(listed.args.get(1..), Some(spec.args.as_slice()));

    kill_process_group(child.pid()).expect("the child is killed");
    child.wait().expect("the child has ended");
}

#[test]
fn this_process_is_not_listed() {
    let found = running_processes().expect("the processes");
    assert_ne!(found.len(), 0);
    assert!(
        found
            .iter()
            .all(|process| process.pid != std::process::id())
    );
}

#[test]
fn the_resident_memory_of_a_process_is_read() {
    let held = vec![1_u8; 64 << 20];
    let bytes = resident_bytes(std::process::id()).expect("a reading");
    assert!(bytes > 64 * MIB, "{bytes}");
    assert!(bytes < 1024 * MIB, "{bytes}");
    assert_eq!(held.last(), Some(&1));
}

#[test]
fn a_process_that_does_not_exist_has_no_reading() {
    assert_eq!(resident_bytes((1 << 22) + 12_345), None);
    assert_eq!(resident_bytes(u32::MAX), None);
    assert!(kill_process_group((1 << 22) + 12_345).is_err());
}
