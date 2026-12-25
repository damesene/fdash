//! What libwebp takes from a C library and Rust's own runtime does not have for this target (`../libc/*.h`).

use std::alloc::{Layout, alloc, alloc_zeroed, dealloc};
use std::ffi::{c_int, c_void};
use std::{ptr, slice};

/// Before each block lies its size, which `free` is not told.
const HEAD: usize = 16;

fn layout(size: usize) -> Option<Layout> {
    Layout::from_size_align(size.checked_add(HEAD)?, HEAD).ok()
}

fn block(size: usize, make: unsafe fn(Layout) -> *mut u8) -> *mut c_void {
    let Some(layout) = layout(size) else {
        return ptr::null_mut();
    };
    // SAFETY: the layout is never empty, and the size lies inside the block.
    unsafe {
        let start = make(layout);
        if start.is_null() {
            return ptr::null_mut();
        }
        start.cast::<usize>().write(size);
        start.add(HEAD).cast()
    }
}

#[unsafe(no_mangle)]
extern "C" fn malloc(size: usize) -> *mut c_void {
    block(size, alloc)
}

#[unsafe(no_mangle)]
extern "C" fn calloc(count: usize, size: usize) -> *mut c_void {
    count
        .checked_mul(size)
        .map_or(ptr::null_mut(), |size| block(size, alloc_zeroed))
}

#[unsafe(no_mangle)]
unsafe extern "C" fn free(at: *mut c_void) {
    if at.is_null() {
        return;
    }
    // SAFETY: C passes only what `malloc` or `calloc` gave it.
    unsafe {
        let start = at.cast::<u8>().sub(HEAD);
        if let Some(layout) = layout(start.cast::<usize>().read()) {
            dealloc(start, layout);
        }
    }
}

#[unsafe(no_mangle)]
unsafe extern "C" fn qsort(
    base: *mut c_void,
    count: usize,
    size: usize,
    compare: extern "C" fn(*const c_void, *const c_void) -> c_int,
) {
    if count < 2 || size == 0 {
        return;
    }
    // SAFETY: C passes `count` items of `size` bytes.
    let items = unsafe { slice::from_raw_parts_mut(base.cast::<u8>(), count * size) };
    // The items in memory of C's alignment, as `compare` reads them.
    let copy = malloc(items.len()).cast::<u8>();
    assert!(!copy.is_null(), "out of memory");
    // SAFETY: the copy is as long as the items.
    let copied = unsafe {
        ptr::copy_nonoverlapping(items.as_ptr(), copy, items.len());
        slice::from_raw_parts(copy, items.len())
    };
    let mut order: Vec<&[u8]> = copied.chunks_exact(size).collect();
    order.sort_by(|a, b| compare(a.as_ptr().cast(), b.as_ptr().cast()).cmp(&0));
    for (to, from) in items.chunks_exact_mut(size).zip(order) {
        to.copy_from_slice(from);
    }
    // SAFETY: made above, no longer used.
    unsafe { free(copy.cast()) };
}
