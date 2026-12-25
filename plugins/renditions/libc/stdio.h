#pragma once
#include <stddef.h>
// Only in code of libwebp that is never linked (it writes animations).
typedef struct FILE FILE;
extern FILE* stderr;
int fprintf(FILE*, const char*, ...);
int snprintf(char*, size_t, const char*, ...);
