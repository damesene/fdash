//! The limit of open files. A test program of its own, because the limit is one of the whole process.

#![cfg(unix)]
#![expect(clippy::disallowed_methods, reason = "a test looks at its own process")]

use fdash_os::process::raise_open_file_limit;
use rustix::process::{Resource, Rlimit, getrlimit, setrlimit};

#[test]
fn a_process_may_open_as_many_files_as_the_system_allows() {
    let maximum = getrlimit(Resource::Nofile).maximum;
    let current = Some(64);
    setrlimit(Resource::Nofile, Rlimit { current, maximum }).expect("a lower limit");
    raise_open_file_limit().expect("the highest limit");
    let limits = std::fs::read_to_string("/proc/self/limits").expect("the limits");
    let files = limits
        .lines()
        .find(|line| line.starts_with("Max open files"));
    let limits: Vec<_> = files
        .expect("the limit")
        .split_whitespace()
        .skip(3)
        .collect();
    assert_eq!(limits.first(), limits.get(1));
    assert_eq!(getrlimit(Resource::Nofile).current, maximum);
}
