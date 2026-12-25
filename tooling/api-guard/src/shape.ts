/** The shape of an API as others see it: what a fingerprint holds (ADR-0048). */

/** A JSON Schema without its texts. A `$ref` names one of the shape's `types`. */
export type JsonSchema = { readonly [keyword: string]: unknown };

export interface ApiShape {
  /** What is there, by name, each with all there is to know about it. A new one is an addition. */
  readonly facts: Readonly<Record<string, string>>;
  /** What the other side must have. A new one is a breaking change. */
  readonly demands: Readonly<Record<string, string>>;
  /** What fdash takes from the other side. */
  readonly takes: Readonly<Record<string, JsonSchema>>;
  /** What fdash gives to the other side. */
  readonly gives: Readonly<Record<string, JsonSchema>>;
  /**
   * Events with a version of their own: an older client loads its state again when it meets a newer one
   * (ADR-0015), so a payload may change with its version.
   */
  readonly events: Readonly<Record<string, { readonly version: number; readonly payload: JsonSchema }>>;
  /** The types the schemas name. */
  readonly types: Readonly<Record<string, JsonSchema>>;
}

/** The records of a shape; the others are optional to write down. */
export const shapeOf = (parts: Partial<ApiShape>): ApiShape => ({
  ...{ facts: {}, demands: {}, takes: {}, gives: {}, events: {}, types: {} },
  ...parts,
});

export type ChangeKind = "breaking" | "addition";

export interface Change {
  readonly kind: ChangeKind;
  readonly text: string;
}
