import { VfsPath } from "@fdash-app/domain";
import { type Calls, callsOf } from "../lines.ts";
import type { DomainMaker } from "./maker.ts";

/**
 * A domain value as JSON: a path as its text form, bytes and maps as lists, everything else as it is. A
 * name that is not UTF-8 is the text TypeScript has for it, with lone surrogates.
 */
function plain(value: unknown): unknown {
  if (value instanceof VfsPath) return value.toString();
  if (value instanceof Uint8Array) return [...value];
  if (value instanceof Map || value instanceof Set) return [...value].map(plain);
  if (Array.isArray(value)) return value.map(plain);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, plain(item)]));
}

/** What `answer` gives for each input, both as JSON. A list of arguments is one input. */
export function domainCalls<T>(name: string, inputs: readonly T[], answer: (input: T) => unknown): Calls {
  const cases = inputs.map((input) => ({ input: plain(input), output: plain(answer(input)) }));
  const outputs = new Map(cases.map(({ input, output }) => [JSON.stringify(input), output]));
  return callsOf(
    name,
    cases.map(({ input }) => input),
    (input) => outputs.get(JSON.stringify(input)),
  );
}

/**
 * Inputs of a function, the same on every machine. `share` asks for more than usual, for a function that
 * decides by many conditions.
 */
export type Many = <T>(name: string, make: (maker: DomainMaker) => T, share?: number) => T[];
