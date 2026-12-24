import { sample, stringMatching } from "fast-check";
import { childNodes, type Node } from "../ir.ts";
import type { Registry } from "../registry.ts";

/** Texts that fit and texts that miss by a little. */
export interface Texts {
  readonly valid: readonly string[];
  readonly near: readonly string[];
}

/** Texts for each pattern of the schemas, by its source. */
export type PatternTexts = ReadonlyMap<string, Texts>;

export async function patternTexts(registry: Registry): Promise<PatternTexts> {
  const sources = new Set(registry.schemas.flatMap(({ key }) => patternsOf(registry.node(key))));
  const texts = new Map<string, Texts>();
  for (const source of sources) texts.set(source, await textsFor(source));
  return texts;
}

function patternsOf(node: Node): string[] {
  if (node.kind !== "text") return childNodes(node).flatMap(patternsOf);
  return node.checks.flatMap((check) => (check.bound === "Pattern" ? [check.source] : []));
}

async function textsFor(source: string): Promise<Texts> {
  const pattern = new RegExp(source);
  // fast-check does not know assertions; the pattern itself decides afterwards.
  const plain = new RegExp(source.replace(/\(\?!(?:[^()]|\([^()]*\))*\)/g, ""));
  const texts = await sample(stringMatching(plain), { seed: 1, numRuns: 200 });
  const valid = texts.filter((text) => text.length <= 200 && pattern.test(text)).slice(0, 24);
  if (valid.length === 0) throw new Error(`No text matches /${source}/`);
  const near = valid.slice(0, 2).flatMap((text) => {
    const middle = Math.floor(text.length / 2);
    const added = ["😀", "\n", " "].map((extra) => text.slice(0, middle) + extra + text.slice(middle));
    return [...added, text.slice(1), `${text}\n`, `${text}\udc80`];
  });
  return { valid, near: [...near, "", "😀"] };
}
