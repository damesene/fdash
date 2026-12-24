/** Syntax tree of one WIT file, before names are resolved and conventions checked. */

/** A type expression: `string`, `list<entry>`, `result<_, plugin-error>`. `_` is `null`. */
export interface AstType {
  readonly name: string;
  readonly args: readonly (AstType | null)[];
  readonly line: number;
}

interface Documented {
  readonly name: string;
  readonly docs: readonly string[];
  readonly line: number;
}

export interface AstField extends Documented {
  readonly type: AstType;
}

export interface AstCase extends Documented {
  readonly type: AstType | null;
}

export type AstItem =
  | { readonly kind: "use"; readonly iface: string; readonly names: readonly string[]; readonly line: number }
  | (Documented & { readonly kind: "alias"; readonly target: AstType })
  | (Documented & { readonly kind: "record"; readonly fields: readonly AstField[] })
  | (Documented & { readonly kind: "enum"; readonly cases: readonly Documented[] })
  | (Documented & { readonly kind: "variant"; readonly cases: readonly AstCase[] })
  | (Documented & {
      readonly kind: "func";
      readonly async: boolean;
      readonly params: readonly AstField[];
      readonly result: AstType | null;
    });

export interface AstInterface extends Documented {
  readonly items: readonly AstItem[];
}

export interface AstWorldItem {
  readonly kind: "import" | "export" | "include";
  readonly target: string;
  readonly line: number;
}

export interface AstWorld extends Documented {
  readonly items: readonly AstWorldItem[];
}

export interface AstFile {
  readonly file: string;
  /** `namespace:name@version` */
  readonly packageId: string;
  readonly interfaces: readonly AstInterface[];
  readonly worlds: readonly AstWorld[];
}
