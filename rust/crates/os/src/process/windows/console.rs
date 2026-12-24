//! Counterpart of what libuv does for Node's `windowsHide`: which console a child gets.

use windows_sys::Win32::System::Console::GetConsoleProcessList;
use windows_sys::Win32::System::Threading::{CREATE_NEW_PROCESS_GROUP, CREATE_NO_WINDOW};

/// The flags for a child. It shares the console of this process, because one of its own costs a
/// process (`conhost.exe`). Ctrl+C there then goes to this process alone, which stops its children in
/// order: a new process group ignores it, and so does everything started in the group. Without a console
/// here the child would open a visible one, so it gets one without a window.
pub(super) fn creation_flags() -> u32 {
    if has_console() {
        CREATE_NEW_PROCESS_GROUP
    } else {
        CREATE_NO_WINDOW
    }
}

fn has_console() -> bool {
    let mut first = 0;
    // SAFETY: the buffer has room for the one number that is asked for.
    unsafe { GetConsoleProcessList(&raw mut first, 1) != 0 }
}

#[cfg(test)]
#[expect(
    clippy::disallowed_methods,
    reason = "the tests start this program as a parent and give its environment on"
)]
mod tests {
    use std::env;
    use std::os::windows::process::CommandExt as _;
    use std::process::{Command, Stdio};
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::thread;

    use windows_sys::Win32::System::Console::{
        CTRL_C_EVENT, GenerateConsoleCtrlEvent, SetConsoleCtrlHandler,
    };
    use windows_sys::Win32::System::Threading::DETACHED_PROCESS;

    use super::*;
    use crate::process::{ChildSpec, ExitStatus, parent_link, spawn};

    const PARENT: &str = "process::windows::console::tests::parent";
    const CHILD: &str = "process::windows::console::tests::child";

    static INTERRUPTED: AtomicBool = AtomicBool::new(false);

    fn arguments(test: &str) -> [&str; 4] {
        ["--ignored", "--exact", test, "--nocapture"]
    }

    /// What a parent that was started with these flags says about its child.
    fn report(flags: u32) -> String {
        let output = Command::new(env::current_exe().expect("this program"))
            .args(arguments(PARENT))
            .creation_flags(flags)
            .stdin(Stdio::null())
            .output()
            .expect("the parent runs");
        String::from_utf8_lossy(&output.stdout).into_owned()
            + &String::from_utf8_lossy(&output.stderr)
    }

    #[test]
    #[ignore = "a process that the tests below start, not a test"]
    fn child() {
        let link = parent_link().expect("a link");
        let mut byte = [0];
        while link.from_peer.read(&mut byte).expect("the parent writes") > 0 {
            link.to_peer.write_all(&byte).expect("the parent reads");
        }
    }

    #[test]
    #[ignore = "a process that the tests below start, not a test"]
    fn parent() {
        unsafe extern "system" fn note(_: u32) -> i32 {
            INTERRUPTED.store(true, Ordering::SeqCst);
            1
        }
        let has_console = has_console();
        // This process may have been started with Ctrl+C ignored, which a child would inherit.
        // SAFETY: no handler is given.
        assert_ne!(unsafe { SetConsoleCtrlHandler(None, 0) }, 0);
        let (child, link) = spawn(&ChildSpec {
            program: env::current_exe().expect("this program").into(),
            args: arguments(CHILD).map(Into::into).to_vec(),
            env: env::vars_os().collect(),
            same_group: false,
        })
        .expect("the child starts");
        let answers = || {
            link.to_peer.write_all(b"\0").expect("the child reads");
            let mut byte = [1];
            // The test harness printed its lines before the child took the link.
            while byte != [0] && link.from_peer.read(&mut byte).is_ok_and(|read| read > 0) {}
            byte == [0]
        };
        assert!(answers());
        let mut processes = [0; 16];
        // SAFETY: the buffer has room for as many numbers as the call says.
        let count = unsafe { GetConsoleProcessList(processes.as_mut_ptr(), 16) };
        let count = usize::try_from(count).expect("a few");
        let shares = processes.iter().take(count).any(|pid| *pid == child.pid());
        if has_console {
            // SAFETY: the handler only sets a flag; the event goes to every process of this console.
            unsafe {
                assert_ne!(SetConsoleCtrlHandler(Some(note), 1), 0);
                assert_ne!(GenerateConsoleCtrlEvent(CTRL_C_EVENT, 0), 0);
            }
            while !INTERRUPTED.load(Ordering::SeqCst) {
                thread::yield_now();
            }
        }
        assert!(answers());
        link.to_peer.close();
        assert_eq!(child.wait().expect("an end"), ExitStatus::Code(0));
        println!("console {has_console}, shared {shares}");
    }

    #[test]
    fn a_child_shares_the_console_of_its_parent_but_not_its_ctrl_c() {
        // A console without a window, so that the test shows none.
        let report = report(CREATE_NO_WINDOW);
        assert!(report.contains("console true, shared true"), "{report}");
    }

    #[test]
    fn a_child_of_a_parent_without_a_console_still_starts() {
        let report = report(DETACHED_PROCESS);
        assert!(report.contains("console false, shared false"), "{report}");
    }
}
