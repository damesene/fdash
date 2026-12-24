//! No counterpart: V8 returns the memory it no longer needs by itself. Alone in its program, so no other
//! test allocates or frees meanwhile.
#![cfg(target_env = "gnu")]

use fdash_os::process::{keep_little_free_memory, resident_bytes, return_free_memory};

const MIB: u64 = 1 << 20;
const LARGE: usize = 20 << 20;
const BLOCK: usize = 1024;
const BLOCKS: usize = 64 * 1024;

#[test]
fn freed_memory_goes_back_to_the_system() {
    let resident = || resident_bytes(std::process::id()).expect("a reading");
    keep_little_free_memory();
    let start = resident();
    // The second one is what counts: after the first glibc would keep as much for the next.
    for _ in 0..2 {
        drop(vec![1_u8; LARGE]);
    }
    let end = resident();
    assert!(end < start + 4 * MIB, "{start} bytes before, {end} after");

    let mut blocks: Vec<Vec<u8>> = (0..BLOCKS).map(|_| vec![1; BLOCK]).collect();
    // What was allocated last stays in use: behind it the allocator keeps everything that was freed.
    let last = blocks.pop().expect("a block");
    let used = resident();
    drop(blocks);
    let kept = resident();
    assert!(kept + 8 * MIB > used, "{used} bytes in use, {kept} after");

    return_free_memory();
    let returned = resident();
    assert!(
        returned + 48 * MIB < kept,
        "{kept} bytes before, {returned} after"
    );
    assert_eq!(last.len(), BLOCK);
}
