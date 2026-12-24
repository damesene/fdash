//! No counterpart: the Node core starts no work that nobody waits for in a process of its own.

/// Lets other programs go first from now on: this thread and those it starts on Linux, the whole process on
/// Windows. It changes nothing when the system refuses.
#[cfg(target_os = "linux")]
pub fn lower_priority() {
    let _refused = rustix::process::nice(10);
}

#[cfg(windows)]
pub fn lower_priority() {
    use windows_sys::Win32::System::Threading::{
        BELOW_NORMAL_PRIORITY_CLASS, GetCurrentProcess, SetPriorityClass,
    };
    // SAFETY: both calls take and give plain values; the handle of the own process is always valid.
    let _refused = unsafe { SetPriorityClass(GetCurrentProcess(), BELOW_NORMAL_PRIORITY_CLASS) };
}
