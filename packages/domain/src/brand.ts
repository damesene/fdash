declare const brand: unique symbol;

/** Nominal typing helper: a `Brand<string, "RootId">` is not assignable from a plain string. */
export type Brand<T, Name extends string> = T & { readonly [brand]: Name };
