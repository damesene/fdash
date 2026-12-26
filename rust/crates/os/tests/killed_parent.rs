//! A process that is killed while it starts children: none of them is left.

#![expect(
    clippy::disallowed_methods,
    clippy::expect_used,
    reason = "a test starts a parent as a program of its own, and waits for what is left of it"
)]

use std::ffi::OsString;
use std::io::{BufRead as _, BufReader};
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

use fdash_os::process::{
    ChildSpec, RunningProcess, Signal, kill_process_group, limit_memory, parent_link,
    running_processes, spawn,
};

/// Enough that some fell into any gap between the start of a child and its tie to the parent.
const ROUNDS: u32 = 40;
/// Children are started side by side, as a core that starts its plugins does.
const THREADS: usize = 4;
/// What a child tells its parent, and the parent the test.
const RUNS: &[u8] = b"<runs>";
const STARTED: &str = "<started>";
const LIMIT: Duration = Duration::from_secs(20);

fn arguments(test: &str, mark: &str) -> [String; 5] {
    ["--ignored", "--exact", test, "--nocapture", mark].map(str::to_owned)
}

#[test]
#[ignore = "a process that the test below starts, not a test"]
fn child() {
    // As the compiler of plugins does, on Windows with a second job.
    limit_memory(1 << 30).expect("a limit");
    let link = parent_link().expect("a link");
    // It fails where the parent is gone already.
    let _heard = link.to_peer.write_all(RUNS);
    while link.from_peer.read(&mut [0; 16]).is_ok_and(|read| read > 0) {}
    // Elsewhere a child ends with its link. Windows has to end it, whatever it does.
    while cfg!(windows) {
        thread::park();
    }
}

#[test]
#[ignore = "a process that the test below starts, not a test"]
fn parent() {
    let mark = std::env::args().next_back().expect("the mark");
    let spec = ChildSpec {
        program: std::env::current_exe().expect("this program").into(),
        args: arguments("child", &mark).map(OsString::from).to_vec(),
        env: std::env::vars_os().collect(),
        same_group: false,
    };
    let (_running, link) = spawn(&spec).expect("a child");
    let (mut told, mut byte) = (Vec::new(), [0]);
    // The test harness prints its lines before the child takes the link.
    while !told.ends_with(RUNS) {
        assert_eq!(link.from_peer.read(&mut byte).expect("the child writes"), 1);
        told.extend(byte);
    }
    thread::scope(|scope| {
        for _ in 0..THREADS {
            scope.spawn(|| {
                loop {
                    let (child, _link) = spawn(&spec).expect("a child");
                    println!("{STARTED}");
                    child.kill(Signal::Kill).expect("it is killed");
                    child.wait().expect("it has ended");
                }
            });
        }
    });
}

/// Starts the parent and kills it alone, as Electron, a user or the system would.
fn kill_while_it_starts_children(round: u32, mark: &str) {
    let mut parent = Command::new(std::env::current_exe().expect("this program"))
        .args(arguments("parent", mark))
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        // Also that of the children, whose test harness prints there.
        .stderr(Stdio::null())
        .spawn()
        .expect("the parent starts");
    let output = parent.stdout.take().expect("its output");
    let mut lines = BufReader::new(output).lines();
    assert!(lines.any(|line| line.is_ok_and(|line| line.contains(STARTED))));
    // Another moment in each round.
    thread::sleep(Duration::from_micros(u64::from(round) * 137));
    parent.kill().expect("the parent is killed");
    parent.wait().expect("the parent has ended");
}

fn marked(mark: &str) -> Vec<RunningProcess> {
    let mut found = running_processes().expect("the processes");
    found.retain(|process| process.args.last().is_some_and(|last| last == mark));
    found
}

#[test]
fn a_parent_that_is_killed_while_it_starts_children_leaves_none() {
    let mark = format!("started-by-{}", std::process::id());
    for round in 0..ROUNDS {
        kill_while_it_starts_children(round, &mark);
    }
    let end = Instant::now() + LIMIT;
    let mut left = marked(&mark);
    while !left.is_empty() && Instant::now() < end {
        thread::sleep(Duration::from_millis(20));
        left = marked(&mark);
    }
    for process in &left {
        // Whatever this answers, the test fails below.
        let _ended = kill_process_group(process);
    }
    assert_eq!(left.len(), 0, "{left:?}");
}
