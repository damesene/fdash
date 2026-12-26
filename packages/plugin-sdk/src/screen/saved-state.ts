import { checkJson, type JsonValue, VIEW_STATE_MAX_BYTES } from "@fdash-app/contracts";

/** The object of `savedState`: what was saved, laid over how it begins, and whether it changed since. */
export class SavedState {
  readonly #before: unknown;
  #value: object | undefined;
  #saved = "";

  constructor(before: unknown) {
    this.#before = before;
  }

  begin<T extends object>(beginning: T): T {
    if (this.#value !== undefined) throw new Error("A screen has one savedState: put all its values into it");
    const value = { ...beginning };
    // Of what an older version of the plugin saved only that counts which still has the same kind.
    for (const [key, one] of Object.entries(isRecord(this.#before) ? this.#before : {}))
      if (!(key in value) || isAlike(one, value[key as keyof T])) Object.assign(value, { [key]: one });
    this.#value = value;
    this.#saved = JSON.stringify(value);
    return value;
  }

  /** The value to save, when it is another one than was saved last. */
  changed(): JsonValue | undefined {
    if (this.#value === undefined) return undefined;
    const text = JSON.stringify(this.#value);
    if (text === this.#saved) return undefined;
    const checked = checkJson(JSON.parse(text), {
      maxBytes: VIEW_STATE_MAX_BYTES,
      name: "The savedState of a screen",
    });
    if (!checked.ok) throw new Error(checked.problem);
    this.#saved = text;
    return checked.value;
  }
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Whether a stored value can stand where one like `other` is expected. */
export function isAlike(value: unknown, other: unknown): boolean {
  if (other === undefined || other === null) return true;
  if (Array.isArray(other)) return Array.isArray(value);
  return typeof other === "object" ? isRecord(value) : typeof value === typeof other;
}
