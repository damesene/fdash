import type { GeneratedFile } from "../generate.ts";
import { Random } from "./random.ts";
import { CHARACTERS } from "./values.ts";

/** Texts at the edges of the JSON grammar, valid and not. */
const TEXTS = [
  "",
  " ",
  "null",
  " true ",
  "false",
  "nul",
  "nulls",
  "True",
  "\ufeffnull",
  "\u00a0null",
  "\t\r\n null",
  "\u000bnull",
  "0",
  "-0",
  "-",
  "+1",
  "01",
  "1.",
  ".5",
  "1.5",
  "1e5",
  "1E+5",
  "1e-7",
  "1e",
  "1e+",
  "1e400",
  "-1e400",
  "1e21",
  "1e-400",
  "0.1e1",
  "123456789012345678901234567890",
  "5e-324",
  "0x10",
  "NaN",
  "Infinity",
  "1 2",
  '"',
  '"a',
  '"a"b',
  "'a'",
  '"\\u00e9"',
  '"\\u00E9"',
  '"\\ud83d\\ude00"',
  '"\\ud83d"',
  '"\\ude00\\ud83d"',
  '"\\ud83dx"',
  '"\\u12"',
  '"\\u12g4"',
  '"\\x41"',
  '"\\/\\b\\f\\n\\r\\t\\"\\\\"',
  '"\t"',
  '"\n"',
  '"\u007f\u2028"',
  '"\\"',
  "[]",
  "[ ]",
  "[1,]",
  "[,1]",
  "[1 2]",
  "[1",
  "]",
  "[1,2]",
  "[[[]]]",
  "[1]]",
  "{}",
  "{ }",
  '{"a":1,}',
  '{"a" 1}',
  "{a:1}",
  '{"a":1 "b":2}',
  '{"a":',
  '{"a":1',
  '{"a":1,"a":2}',
  '{"b":1,"a":2,"b":3}',
  '{"b":1,"2":1,"1":1,"01":1,"-1":1,"4294967294":1,"4294967295":1}',
  '{"":0}',
  '{"\\ud800":1}',
  "{1:1}",
  "//",
  "/**/1",
];

/**
 * How JavaScript reads and writes JSON: `[text, JSON.stringify(JSON.parse(text))]`, or `[text, null]` for
 * a text that `JSON.parse` refuses.
 */
export function jsonVectors(count: number): GeneratedFile {
  const random = new Random("json");
  const numbers = Array.from({ length: count }, () => String(anyNumber(random)));
  const strings = Array.from({ length: count }, () =>
    JSON.stringify(random.text(random.below(8), CHARACTERS)),
  );
  const broken = Array.from({ length: count }, () => damaged(random, random.pick(TEXTS)));
  const texts = [...new Set([...TEXTS, ...numbers, ...strings, ...broken])].filter(
    (text) => !text.includes("__proto__"),
  );
  const lines = texts.map((text) => JSON.stringify([text, rewritten(text)]));
  return { path: "rust/vectors/json.jsonl", content: `${lines.join("\n")}\n` };
}

function rewritten(text: string): string | null {
  try {
    return JSON.stringify(JSON.parse(text));
  } catch {
    return null;
  }
}

/** Any finite number: random bits, so every exponent is as likely. */
function anyNumber(random: Random): number {
  const view = new DataView(new ArrayBuffer(8));
  view.setUint32(0, random.below(2 ** 32));
  view.setUint32(4, random.below(2 ** 32));
  const number = view.getFloat64(0);
  return Number.isFinite(number) ? number : random.next();
}

function damaged(random: Random, text: string): string {
  const at = random.below(text.length + 1);
  const added = random.pick([
    "",
    "",
    ",",
    ":",
    '"',
    "\\",
    "{",
    "[",
    "]",
    "}",
    "0",
    "e",
    ".",
    "-",
    " ",
    "\u0000",
    "é",
  ]);
  return text.slice(0, at) + added + text.slice(at + random.below(2));
}
