/** The resolved plugin runtime interface, checked against the conventions of ADR-0023. */

export const PRIMITIVES = [
  "bool",
  "u8",
  "u16",
  "u32",
  "u64",
  "s8",
  "s16",
  "s32",
  "s64",
  "f64",
  "string",
] as const;

export type Primitive = (typeof PRIMITIVES)[number];

export type TypeRef =
  | { readonly kind: "primitive"; readonly name: Primitive }
  | { readonly kind: "list"; readonly element: TypeRef }
  | { readonly kind: "option"; readonly inner: TypeRef }
  /** A named type; names are unique in the package. `json` is the JSON alias. */
  | { readonly kind: "named"; readonly name: string };

export interface FieldDef {
  readonly name: string;
  readonly type: TypeRef;
  readonly docs: readonly string[];
}

export interface CaseDef {
  readonly name: string;
  readonly type: TypeRef | null;
  readonly docs: readonly string[];
}

export type TypeBody =
  | { readonly kind: "record"; readonly fields: readonly FieldDef[] }
  | { readonly kind: "enum"; readonly cases: readonly CaseDef[] }
  | { readonly kind: "variant"; readonly cases: readonly CaseDef[] }
  | { readonly kind: "alias"; readonly target: TypeRef }
  /** `type json = string`: JSON text in WIT, an embedded JSON value on the wire. */
  | { readonly kind: "json" };

export interface TypeDef {
  readonly name: string;
  readonly iface: string;
  readonly docs: readonly string[];
  readonly body: TypeBody;
}

export interface FuncDef {
  readonly name: string;
  readonly docs: readonly string[];
  readonly params: readonly FieldDef[];
  /**
   * `null`: no result, a one-way notification. Otherwise `result<ok, plugin-error>`, where `ok` is
   * `null` for `_`.
   */
  readonly result: { readonly ok: TypeRef | null } | null;
}

export type InterfaceRole = "types" | "import" | "export";

export interface InterfaceDef {
  readonly name: string;
  readonly docs: readonly string[];
  /** Implemented inside the plugin process by the runtime (`@local`); never a message. */
  readonly local: boolean;
  readonly role: InterfaceRole;
  /** For exports: every plugin must implement it (an export of the base world). */
  readonly required: boolean;
  readonly funcs: readonly FuncDef[];
}

export interface WitModel {
  /** `fdash:plugin` */
  readonly packageName: string;
  readonly version: string;
  readonly interfaces: readonly InterfaceDef[];
  /** Every named type, each after the types it refers to. */
  readonly types: readonly TypeDef[];
}

/** Doc line that marks an interface as local to the plugin process. */
export const LOCAL_MARKER = "@local";
/** The error type every request returns in `result<_, plugin-error>`. */
export const ERROR_TYPE = "plugin-error";
/** The alias that carries JSON values. */
export const JSON_TYPE = "json";
