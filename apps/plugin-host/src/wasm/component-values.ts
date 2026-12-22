import { pluginRuntime } from "@fdash-app/contracts";

type ComponentType = pluginRuntime.ComponentType;
type Body = pluginRuntime.ComponentTypeBody;

/**
 * Values of the plugin runtime interface between their JSON form (what the JSON-RPC wire and
 * JavaScript plugins use, ADR-0023) and the form a WebAssembly component sees through jco
 * (ADR-0037), driven by the generated `COMPONENT_TYPES`: 64-bit integers are `bigint`, enum values
 * and variant tags kebab-case, `json` is JSON text, and an absent option is `undefined`.
 */

/** A value the other side cannot represent: an unsafe integer, invalid JSON text. */
export class ComponentValueError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ComponentValueError";
  }
}

/** Where a value sits: an `option` in a field or a parameter is left out, elsewhere it is `null`. */
export type Position = "field" | "value";

const enumsFromWit = new Map<string, ReadonlyMap<string, string>>();

function body(name: string): Body {
  const found = pluginRuntime.COMPONENT_TYPES[name];
  if (found === undefined) throw new ComponentValueError(`Unknown type ${name}`);
  return found;
}

function fromWitEnum(name: string, cases: Readonly<Record<string, string>>): ReadonlyMap<string, string> {
  let map = enumsFromWit.get(name);
  if (map === undefined) {
    map = new Map(Object.entries(cases).map(([json, wit]) => [wit, json]));
    enumsFromWit.set(name, map);
  }
  return map;
}

function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null) throw new ComponentValueError("Expected a record");
  return value as Record<string, unknown>;
}

function asTagged(value: unknown): { tag: unknown; val?: unknown } {
  return asRecord(value) as { tag: unknown; val?: unknown };
}

function asList(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new ComponentValueError("Expected a list");
  return value;
}

/** A value of the JSON form as the component takes it. */
export function toComponent(type: ComponentType, value: unknown): unknown {
  if (typeof type === "string") {
    if (type === "bigint") return BigInt(value as number);
    if (type === "json") return JSON.stringify(value);
    return value;
  }
  if ("list" in type) return asList(value).map((item) => toComponent(type.list, item));
  if ("option" in type)
    return value === undefined || value === null ? undefined : toComponent(type.option, value);
  return toComponentRef(type.ref, value);
}

function toComponentRef(name: string, value: unknown): unknown {
  const def = body(name);
  if ("record" in def) {
    const record = asRecord(value);
    return Object.fromEntries(def.record.map(([field, type]) => [field, toComponent(type, record[field])]));
  }
  if ("enum" in def) return def.enum[value as string] ?? value;
  const tagged = asTagged(value);
  const kase = def.variant.find(([tag]) => tag === tagged.tag);
  if (kase === undefined) throw new ComponentValueError(`Unknown case '${String(tagged.tag)}' of ${name}`);
  const [, wit, type] = kase;
  return type === null ? { tag: wit } : { tag: wit, val: toComponent(type, tagged.val) };
}

/** A value the component gave, in the JSON form. */
export function fromComponent(type: ComponentType, value: unknown, position: Position): unknown {
  if (typeof type === "string") {
    if (type === "bigint") return safeNumber(value as bigint);
    if (type === "json") return parseJson(value as string);
    return value;
  }
  if ("list" in type) return asList(value).map((item) => fromComponent(type.list, item, "value"));
  if ("option" in type) {
    if (value === undefined || value === null) return position === "field" ? undefined : null;
    return fromComponent(type.option, value, "value");
  }
  return fromComponentRef(type.ref, value);
}

function fromComponentRef(name: string, value: unknown): unknown {
  const def = body(name);
  if ("record" in def) {
    const record = asRecord(value);
    const out: Record<string, unknown> = {};
    for (const [field, type] of def.record) {
      const converted = fromComponent(type, record[field], "field");
      if (converted !== undefined) out[field] = converted;
    }
    return out;
  }
  if ("enum" in def) return fromWitEnum(name, def.enum).get(value as string) ?? value;
  const tagged = asTagged(value);
  const kase = def.variant.find(([, wit]) => wit === tagged.tag);
  if (kase === undefined) throw new ComponentValueError(`Unknown case '${String(tagged.tag)}' of ${name}`);
  const [tag, , type] = kase;
  return type === null ? { tag } : { tag, val: fromComponent(type, tagged.val, "value") };
}

/** 64-bit integers travel as JSON numbers, limited to the safe integers (ADR-0023). */
function safeNumber(value: bigint): number {
  const number = Number(value);
  if (!Number.isSafeInteger(number)) {
    throw new ComponentValueError(`The integer ${value} is larger than JSON numbers carry exactly`);
  }
  return number;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new ComponentValueError(`A json value is not valid JSON: ${text.slice(0, 80)}`);
  }
}
