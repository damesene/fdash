//! Starting, environment, permissions, groups and exits.

use std::time::Duration;

use fdash_application::ports::{
    ExitStatus, KillSignal, ProcessLauncher, ProcessPermissions, Program,
};
use fdash_domain::DomainErrorCode;
use fdash_json::Json;

use super::{executable, file, fixture, launcher, number, run, spec, start};

#[test]
fn the_child_gets_the_environment_of_the_spec_only() {
    run(async {
        let mut asked = spec(fixture("echo-child.mjs"));
        asked.env = vec![("FDASH_PROBE".to_owned(), "1".to_owned())];
        let mut child = start(&asked);
        child.of_type("ready").await;
        child.send(r#"{"type":"env"}"#);
        let answer = child.of_type("env").await;
        let Some(Json::List(keys)) = answer.get("keys") else {
            panic!("a list of names");
        };
        assert!(keys.contains(&"FDASH_PROBE".into()));
        for inherited in ["PATH", "HOME", "USERNAME", "CARGO_MANIFEST_DIR"] {
            assert!(
                !keys.contains(&inherited.into()),
                "{inherited} was inherited"
            );
        }
    });
}

#[test]
fn permissions_hold_in_the_child() {
    let folder = tempfile::tempdir().expect("a folder");
    let paths = ["allowed", "forbidden"].map(|name| folder.path().join(name));
    let files = ["input.txt", "secret.txt"];
    for (path, file) in paths.iter().zip(files) {
        std::fs::create_dir(path).expect("a new folder");
        std::fs::write(path.join(file), "content").expect("a new file");
    }
    let [allowed, forbidden] = paths.map(|path| path.to_str().expect("a readable path").to_owned());
    let mut asked = spec(Program::Node {
        entry: file("packages/adapters-node/test-fixtures/permission-probe.mjs"),
        runtime_args: Vec::new(),
        permissions: Some(ProcessPermissions {
            fs_read: vec![
                file("packages/adapters-node/test-fixtures"),
                allowed.clone(),
            ],
            fs_write: vec![allowed.clone()],
            ..ProcessPermissions::default()
        }),
    });
    asked.args = vec![allowed, forbidden];
    run(async {
        let mut child = start(&asked);
        let report = child.message("permissionApi", "false").await;
        for (name, expected) in [
            ("readAllowed", "allowed"),
            ("readForbidden", "denied"),
            ("writeAllowed", "allowed"),
            ("writeForbidden", "denied"),
            ("network", "denied"),
            ("childProcess", "denied"),
            ("worker", "denied"),
        ] {
            assert_eq!(report.get(name), Some(&expected.into()), "{name}");
        }
    });
}

/// Whether a process runs; one that has ended and waits to be collected does not.
fn is_alive(pid: u32) -> bool {
    if cfg!(windows) {
        let filter = format!("PID eq {pid}");
        let output = std::process::Command::new("tasklist")
            .args(["/NH", "/FI", &filter])
            .output()
            .expect("the list of processes");
        return String::from_utf8_lossy(&output.stdout).contains(&pid.to_string());
    }
    std::fs::read_to_string(format!("/proc/{pid}/stat")).is_ok_and(|stat| {
        !stat
            .rsplit(')')
            .next()
            .is_some_and(|rest| rest.starts_with(" Z"))
    })
}

#[test]
fn a_kill_reaches_what_the_child_started() {
    run(async {
        let mut child = start(&spec(fixture("echo-child.mjs")));
        child.of_type("ready").await;
        child.send(r#"{"type":"spawnGrandchild"}"#);
        let started = child.of_type("grandchild").await;
        let grandchild = format!("{}", number(&started, "pid"));
        let grandchild = grandchild.parse().expect("a process id");
        assert!(is_alive(grandchild));
        child.started.process.kill(KillSignal::Term);
        assert_eq!(child.exit().await, ExitStatus::Signal("SIGTERM".to_owned()));
        while is_alive(grandchild) {
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
        // Nothing is signalled any more: the number may be another process's.
        child.started.process.kill(KillSignal::Kill);
    });
}

/// Kills one process alone, as the system does when memory runs out.
fn kill_from_outside(pid: u32) {
    let pid = pid.to_string();
    let (program, args) = if cfg!(windows) {
        ("taskkill", vec!["/F", "/PID", &pid])
    } else {
        ("bash", vec!["-c", "kill -9 $0", &pid])
    };
    let output = std::process::Command::new(program).args(args).output();
    assert!(output.expect("the program starts").status.success());
}

/// A plugin sandbox in an endless loop never hears that its worker has gone.
#[test]
fn what_the_child_started_ends_with_it_when_something_else_killed_it() {
    run(async {
        let mut child = start(&spec(fixture("echo-child.mjs")));
        child.of_type("ready").await;
        child.send(r#"{"type":"spawnGrandchild"}"#);
        let started = child.of_type("grandchild").await;
        let grandchild = format!("{}", number(&started, "pid"));
        let grandchild = grandchild.parse().expect("a process id");
        assert!(is_alive(grandchild));
        kill_from_outside(child.started.process.pid());
        child.exit().await;
        // It would end by itself after 15 s.
        let ended = async {
            while is_alive(grandchild) {
                tokio::time::sleep(Duration::from_millis(20)).await;
            }
        };
        let limit = Duration::from_secs(5);
        let ended = tokio::time::timeout(limit, ended).await;
        assert!(ended.is_ok(), "the grandchild runs on");
    });
}

/// A plugin sandbox stays in its worker's group (ADR-0024). Windows has only jobs, which reach everything.
#[cfg(unix)]
#[test]
fn a_child_in_the_callers_group_is_killed_alone() {
    run(async {
        let mut asked = spec(fixture("echo-child.mjs"));
        asked.same_group = true;
        let mut child = start(&asked);
        child.of_type("ready").await;
        child.send(r#"{"type":"spawnGrandchild"}"#);
        let started = child.of_type("grandchild").await;
        let grandchild = format!("{}", number(&started, "pid"));
        child.started.process.kill(KillSignal::Kill);
        assert_eq!(child.exit().await, ExitStatus::Signal("SIGKILL".to_owned()));
        // It ends by itself after 15 s.
        assert!(is_alive(grandchild.parse().expect("a process id")));
    });
}

#[test]
fn a_program_that_is_missing_is_an_error_and_a_missing_module_an_exit() {
    let missing = file("rust") + "/no-such-program";
    let error = launcher()
        .spawn(&spec(executable(missing)))
        .expect_err("nothing can start");
    assert_eq!(error.code, DomainErrorCode::IoError);

    run(async {
        let mut child = start(&spec(Program::Node {
            entry: file("rust") + "/no-such-module.mjs",
            runtime_args: Vec::new(),
            permissions: None,
        }));
        assert_eq!(child.exit().await, ExitStatus::Code(1));
    });
}
