/**
 * The part of zod's internal definitions the generator reads. zod documents `_zod.def` as the way
 * for libraries to walk a schema; whatever is not described here makes `ir.ts` fail.
 */
export interface ZodSchema {
  readonly _zod: { readonly def: ZodDef };
  safeParse(value: unknown): ZodResult;
}

type ZodResult =
  | { readonly success: true; readonly data: unknown }
  | {
      readonly success: false;
      readonly error: {
        readonly issues: readonly { readonly path: readonly PropertyKey[]; readonly message: string }[];
      };
    };

export interface ZodDef {
  readonly type: string;
  readonly format?: string;
  readonly checks?: readonly { readonly _zod: { readonly def: ZodCheckDef } }[];
  readonly shape?: Readonly<Record<string, ZodSchema>>;
  readonly catchall?: ZodSchema;
  readonly element?: ZodSchema;
  readonly innerType?: ZodSchema;
  readonly defaultValue?: unknown;
  readonly options?: readonly ZodSchema[];
  readonly discriminator?: string;
  readonly items?: readonly ZodSchema[];
  readonly rest?: ZodSchema | null;
  readonly keyType?: ZodSchema;
  readonly valueType?: ZodSchema;
  readonly mode?: string;
  readonly values?: readonly unknown[];
  readonly entries?: Readonly<Record<string, unknown>>;
  readonly getter?: () => ZodSchema;
  readonly error?: unknown;
}

export interface ZodCheckDef {
  readonly check: string;
  readonly format?: string;
  readonly minimum?: number;
  readonly maximum?: number;
  readonly value?: number;
  readonly inclusive?: boolean;
  readonly pattern?: RegExp;
  readonly abort?: boolean | undefined;
  readonly error?: (issue: object) => string | undefined;
}

export function isZodSchema(value: unknown): value is ZodSchema {
  return typeof value === "object" && value !== null && "_zod" in value;
}
