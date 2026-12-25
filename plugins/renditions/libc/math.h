#pragma once
double ceil(double);
double exp(double);
float expf(float);
double fabs(double);
double floor(double);
double log(double);
float logf(float);
double log10(double);
double pow(double, double);
double sqrt(double);
float sqrtf(float);
#define isinf(value) __builtin_isinf(value)
#define isnan(value) __builtin_isnan(value)
// Only for emmintrin.h; libwebp calls none of what needs them.
float fabsf(float);
long lrint(double);
long long llrint(double);
long long llrintf(float);
