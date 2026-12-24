//! No counterpart: V8 returns the memory it no longer needs by itself. So does the allocator of Windows;
//! the one of Linux (glibc) keeps what a very large answer needed, hundreds of megabytes, for good.

/// More free memory than this at the end of a heap goes back to the system at once.
#[cfg(target_env = "gnu")]
const KEPT_AT_THE_END: libc::c_int = 1 << 20;

/// Lets the allocator keep little of what is freed. Without it glibc raises its limits with every large
/// block that is freed, up to 64 MiB for each of its heaps, and [`return_free_memory`] does not reach
/// the end of a heap. To be called once, at the start.
#[cfg(target_env = "gnu")]
pub fn keep_little_free_memory() {
    // SAFETY: the call takes two numbers and sets a limit of the allocator under its own lock.
    let _accepted = unsafe { libc::mallopt(libc::M_TRIM_THRESHOLD, KEPT_AT_THE_END) };
}

/// Gives freed memory between blocks still in use back to the system. It blocks for as long as it takes
/// to look through the free memory.
#[cfg(target_env = "gnu")]
pub fn return_free_memory() {
    // SAFETY: the call takes a number and only touches memory that the allocator holds free.
    let _returned = unsafe { libc::malloc_trim(0) };
}

#[cfg(not(target_env = "gnu"))]
pub fn keep_little_free_memory() {}

#[cfg(not(target_env = "gnu"))]
pub fn return_free_memory() {}
