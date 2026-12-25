//! The memory limit of a process. A program of its own: the limit stays for the whole process.

use fdash_os::process::limit_memory;

#[test]
fn a_process_gets_no_more_memory_than_its_limit() {
    let mut memory: Vec<u8> = Vec::new();
    memory.try_reserve_exact(1 << 30).expect("no limit yet");
    drop(memory);
    limit_memory(512 << 20).expect("a limit");
    let mut memory: Vec<u8> = Vec::new();
    assert!(memory.try_reserve_exact(1 << 30).is_err());
    memory.try_reserve_exact(64 << 20).expect("room for this");
    memory.resize(64 << 20, 1);
}
