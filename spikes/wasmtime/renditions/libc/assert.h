// The few names of the C library that libwebp uses, instead of a C library; ../src/libc.rs implements them.
#pragma once
#define assert(condition) ((void)0)
#define static_assert _Static_assert
