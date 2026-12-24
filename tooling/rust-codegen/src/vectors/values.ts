import type { Check, LengthCheck, Node } from "../ir.ts";
import type { Registry } from "../registry.ts";
import type { PatternTexts, Texts } from "./pattern-texts.ts";
import type { Random } from "./random.ts";

/** Texts are measured in code points and matched in UTF-16 units: these tell the two apart. */
export const CHARACTERS = [
  "a",
  "Z",
  "0",
  "-",
  " ",
  "/",
  '"',
  "\\",
  "\n",
  "\u0000",
  "\u007f",
  "é",
  "e\u0301",
  "\u2028",
  "\ufeff",
  "中",
  "😀",
  "\ud800",
  "\udc80",
  "\udcff",
];

/** One of every JSON type, and the numbers at the edge of what is whole and safe. */
const JUNK: readonly unknown[] = [
  null,
  true,
  false,
  0,
  -1,
  1.5,
  2 ** 53,
  -(2 ** 53),
  1e300,
  "",
  "x",
  "7",
  "😀",
  [],
  [null],
  {},
  { x: 1 },
  "\udc80",
];
/** A longer text or list would only make the files large. */
const LONGEST_TEXT = 300;
const LONGEST_LIST = 24;
const DEEPEST = 5;

/** Makes JSON values for a schema: most parts fit, some are off by a little and some are junk. */
export class ValueMaker {
  readonly #registry: Registry;
  readonly #patterns: PatternTexts;
  readonly #random: Random;
  /** How often a part is made wrong on purpose. */
  readonly #noise: number;

  constructor(registry: Registry, patterns: PatternTexts, random: Random, noise: number) {
    this.#registry = registry;
    this.#patterns = patterns;
    this.#random = random;
    this.#noise = noise;
  }

  make(node: Node, depth = 0): unknown {
    const random = this.#random;
    if (random.chance(this.#noise)) return random.pick(JUNK);
    switch (node.kind) {
      case "ref":
        return this.make(this.#registry.resolve(node), depth);
      case "text":
        return this.#text(node);
      case "number":
        return this.#number(node);
      case "bool":
        return random.chance(0.5);
      case "null":
        return null;
      case "unknown":
      case "json":
        return random.pick(JUNK);
      case "values":
        return random.pick(node.values);
      case "list":
        return this.#times(node.checks, depth, () => this.make(node.item, depth + 1));
      case "tuple":
        return this.#tuple(node.items, depth);
      case "object":
        return this.#object(node, depth);
      case "record":
        return Object.fromEntries(
          this.#times(
            [],
            depth,
            () => [String(this.make(node.key)), this.make(node.value, depth + 1)] as const,
          ),
        );
      case "union":
      case "tagged":
        return this.make(this.#option(node.options, depth), depth);
      case "nullable":
        return random.chance(0.3) ? null : this.make(node.inner, depth);
    }
  }

  /** A deep value takes the option that ends it soonest. */
  #option(options: readonly Node[], depth: number): Node {
    const last = options.at(0);
    return depth > DEEPEST && last !== undefined ? last : this.#random.pick(options);
  }

  #times<T>(checks: readonly LengthCheck[], depth: number, make: () => T): T[] {
    const count = depth > DEEPEST ? 0 : this.#length(checks, LONGEST_LIST, 3);
    return Array.from({ length: count }, make);
  }

  /** A length, often right at a limit or just beyond it. */
  #length(checks: readonly LengthCheck[], longest: number, usual: number): number {
    const limits = checks.map(({ limit }) => limit).filter((limit) => limit <= longest);
    const least = checks.find(({ bound }) => bound === "Min")?.limit ?? 0;
    if (limits.length > 0 && this.#random.chance(0.25))
      return Math.max(
        0,
        this.#random.pick(limits) + (this.#random.chance(this.#noise * 4) ? this.#random.pick([-1, 1]) : 0),
      );
    const most = checks.find(({ bound }) => bound === "Max")?.limit ?? usual;
    return Math.min(least + this.#random.below(usual + 1), Math.max(least, most));
  }

  #text({ format, checks }: Extract<Node, { kind: "text" }>): string {
    const random = this.#random;
    const pattern = checks.find((check) => check.bound === "Pattern");
    if (pattern !== undefined) return this.#from(this.#patterns.get(pattern.source));
    if (format === "url") return this.#from(URLS);
    if (format === "base64") return this.#from(BASE64);
    const count = this.#length(checks.filter(isLength), LONGEST_TEXT, 6);
    return random.text(count, random.chance(0.5) ? CHARACTERS.slice(0, 6) : CHARACTERS);
  }

  #from(texts: Texts | undefined): string {
    const near = this.#random.chance(this.#noise * 3);
    return this.#random.pick((near ? texts?.near : texts?.valid) ?? []);
  }

  #number({ whole, checks }: Extract<Node, { kind: "number" }>): number {
    const random = this.#random;
    const limits = checks.map(({ limit }) => limit);
    if (limits.length > 0 && random.chance(0.3))
      return random.pick(limits) + (random.chance(this.#noise * 4) ? random.pick([-1, 1, 0.5]) : 0);
    const least = checks.find(({ bound }) => bound === "Min")?.limit ?? -1000;
    const most = checks.find(({ bound }) => bound === "Max")?.limit ?? 2 ** random.below(50);
    const value = least + random.next() * Math.max(0, most - least);
    return whole ? Math.round(value) : value;
  }

  #tuple(items: readonly Node[], depth: number): unknown[] {
    const values = items.map((item) => this.make(item, depth + 1));
    if (this.#random.chance(this.#noise)) return values.slice(1);
    return this.#random.chance(this.#noise) ? [...values, null] : values;
  }

  #object({ fields }: Extract<Node, { kind: "object" }>, depth: number): object {
    const random = this.#random;
    const entries = fields.flatMap(({ name, presence, node }): [string, unknown][] => {
      const missing = presence === "required" ? this.#noise : depth > DEEPEST ? 1 : 0.4;
      return random.chance(missing) ? [] : [[name, this.make(node, depth + 1)]];
    });
    if (random.chance(this.#noise))
      entries.push([random.pick(["other", "x-other", "7", "é\ud800"]), random.pick(JUNK)]);
    if (random.chance(this.#noise)) entries.push(["another", 1]);
    // The order of the fields says nothing.
    return Object.fromEntries(random.chance(0.3) ? entries.reverse() : entries);
  }
}

const isLength = (check: Check): check is LengthCheck => check.bound !== "Pattern";

const URLS: Texts = {
  valid: [
    "https://example.com",
    " https://example.com/a?b=c#d ",
    "http://[::1]:8080/",
    "https://exa\tmple.com/\n",
    "mailto:a@example.com",
    "https://é.example/ü",
    "file:///C:/x",
    "http:example.com",
  ],
  near: ["https://example.com:99999", "//example.com", "example.com", "https://", ""],
};
const BASE64: Texts = {
  valid: ["", "YQ==", "YWI=", "YWJj", "YR==", "YWJjZA=="],
  near: ["YQ=", "YQ", "Y===", "====", "YW Jj", "YWJj\n", "YWJ-", "YQ==YQ==", "é==="],
};
