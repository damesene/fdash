import type { GeneratedFile } from "../generate.ts";

/** A function's inputs and answers. Everything in a call is JSON, `undefined` answers are `null`. */
export interface Calls {
  readonly name: string;
  readonly calls: readonly { readonly input: unknown; readonly output: unknown }[];
}

/** The answers of `answer` for the inputs, without repeats. */
export function callsOf<T>(name: string, inputs: readonly T[], answer: (input: T) => unknown): Calls {
  const distinct = new Map(inputs.map((input) => [JSON.stringify(input), input]));
  return { name, calls: [...distinct.values()].map((input) => ({ input, output: answer(input) })) };
}

/** A file of calls, one JSON line each: `[function, input, output]`. */
export function callsFile(path: string, functions: readonly Calls[]): GeneratedFile {
  const lines = functions.flatMap(({ name, calls }) =>
    calls.map(({ input, output }) => JSON.stringify([name, input, output ?? null])),
  );
  return { path, content: `${lines.join("\n")}\n` };
}
