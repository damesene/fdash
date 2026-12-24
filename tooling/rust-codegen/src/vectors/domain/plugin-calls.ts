import * as domain from "@fdash-app/domain";
import type { Calls } from "../lines.ts";
import type { DomainMaker } from "./maker.ts";
import { domainCalls, type Many } from "./plain.ts";

/** Plugins: versions, states, forms, file types and renditions. */
export function pluginCalls(many: Many): Calls[] {
  return [
    domainCalls("compareVersions", many("versions", versionPair, 3), ([left, right]) => {
      const [a, b] = [domain.parseVersion(left), domain.parseVersion(right)];
      if (a === undefined || b === undefined) return [a !== undefined, b !== undefined];
      return Math.sign(domain.compareVersions(a, b));
    }),
    domainCalls("satisfiesRange", many("ranges", versionAndRange, 4), ([version, range]) => ({
      valid: domain.isValidRange(range),
      satisfied: domain.satisfiesRange(version, range),
    })),
    domainCalls("plugin", many("plugins", plugin), (value) => ({
      active: domain.isPluginActive(value),
      enabled: domain.enablePlugin(value),
      disabled: domain.disablePlugin(value),
      autoDisabled: domain.autoDisablePlugin(value, "Crashed 3 times"),
      failed: domain.failPlugin(value, "No handshake"),
    })),
    domainCalls("checkFormValues", many("forms", formCase, 3), ([schema, input, partial]) =>
      domain.checkFormValues(schema, input, { partial }),
    ),
    domainCalls("formSchema", many("form schemas", formSchema), (schema) => ({
      defaults: domain.formDefaults(schema),
      secret: domain.secretFields(schema),
    })),
    domainCalls("probeContent", many("probes", probe, 2), ([head, candidates]) => ({
      text: domain.looksLikeText(head),
      type: domain.probeContent(head, candidates) ?? null,
    })),
    domainCalls("hexBytes", ["", "00", "474000", "ffd8ff"], domain.hexBytes),
    domainCalls("renditionBucketFor", [0, 1, 127.5, 128, 128.01, 300, 1024, 1025, 2048, 9999], (edge) => ({
      bucket: domain.renditionBucketFor(edge),
      isBucket: domain.isRenditionBucket(edge),
    })),
  ];
}

const VERSION_NUMBERS = ["0", "0", "1", "1", "2", "10"];
const PRERELEASES = ["-0", "-1", "-02", "-alpha", "-alpha.1", "-alpha.beta", "-rc.10", "-rc.9", "-a..b"];
const BROKEN = [
  "1.2",
  "01.2.3",
  "1.2.3-",
  "1.2.3+",
  "v1.2.3",
  "1.2.3.4",
  "1.2.3+a+b",
  "1.2.1234567890",
  "x",
  "",
];

function versionText({ random }: DomainMaker): string {
  if (random.chance(0.08)) return random.pick(BROKEN);
  const numbers = [0, 1, 2].map(() => random.pick(VERSION_NUMBERS)).join(".");
  const prerelease = random.chance(0.3) ? random.pick(PRERELEASES) : "";
  return `${numbers}${prerelease}${random.chance(0.1) ? "+build.7-x" : ""}`;
}

/** A version that differs from `version` in one number, in its pre-release or not at all. */
function near(maker: DomainMaker, version: string): string {
  const { random } = maker;
  const [release = "", ...prerelease] = version.split("-");
  const numbers = release.split(".");
  const place = random.below(numbers.length);
  if (random.chance(0.6)) numbers[place] = String(Number(numbers[place]) + 1);
  if (random.chance(0.5)) numbers.fill("0", place + 1);
  const own = prerelease.length > 0 && random.chance(0.4) ? `-${prerelease.join("-")}` : "";
  return `${numbers.join(".")}${random.chance(0.4) ? random.pick(PRERELEASES) : own}`;
}

function versionPair(maker: DomainMaker): readonly [string, string] {
  const version = versionText(maker);
  const other = maker.random.chance(0.8) ? near(maker, version) : versionText(maker);
  return maker.random.chance(0.5) ? [version, other] : [other, version];
}

/** A range, and a version that is often close to one of its bounds. */
function versionAndRange(maker: DomainMaker): readonly [string, string] {
  const range = rangeText(maker);
  const bound = /\d[^\s|]*/.exec(range)?.[0];
  const close = bound !== undefined && maker.random.chance(0.8);
  return [close ? near(maker, bound) : versionText(maker), range];
}

function rangeText(maker: DomainMaker): string {
  const { random } = maker;
  const comparator = () =>
    `${random.pick(["^", "~", ">=", "<=", ">", "<", "=", "", ""])}${versionText(maker)}`;
  const set = () =>
    random.chance(0.1)
      ? random.pick(["*", " * ", "", "* 1.0.0"])
      : Array.from({ length: 1 + random.below(2) }, comparator).join(random.pick([" ", "  ", "\u00a0"]));
  return Array.from({ length: 1 + random.below(2) }, set).join(random.pick(["||", " || "]));
}

const plugin = (maker: DomainMaker): domain.Plugin => ({
  id: "acme" as domain.PluginId,
  version: "1.0.0",
  source: maker.random.pick(["builtin", "installed"]),
  status: maker.random.pick(domain.PLUGIN_STATUSES),
  ...maker.option("reason", () => "Out of date"),
});

const TEXTS = ["", "a", "zip", "😀", "\ud800", "long text"];
const NUMBERS = [-1, 0, 0.5, 1, 7, 1e21];

function field(maker: DomainMaker): domain.FormFieldSchema {
  const { random } = maker;
  const texts = () => maker.list(3, () => random.pick(TEXTS));
  const number = () => random.pick(NUMBERS);
  return random.pick<() => domain.FormFieldSchema>([
    () => ({
      type: "string",
      ...maker.option("default", () => random.pick(TEXTS)),
      ...maker.option("enum", texts, 0.3),
      ...maker.option("minLength", () => 1 + random.below(2), 0.4),
      ...maker.option("maxLength", () => 1 + random.below(2), 0.4),
      ...maker.option("secret", () => random.chance(0.7)),
    }),
    () => ({
      type: random.pick(["number", "integer"]),
      ...maker.option("default", number),
      ...maker.option("minimum", number),
      ...maker.option("maximum", number),
    }),
    () => ({ type: "boolean", ...maker.option("default", () => random.chance(0.5)) }),
    () => ({
      type: "array",
      items: { type: "string", ...maker.option("enum", texts) },
      ...maker.option("default", texts),
    }),
  ])();
}

const KEYS = ["name", "level", "b", "2", "1"];

const formSchema = (maker: DomainMaker): domain.FormSchema => ({
  type: "object",
  properties: Object.fromEntries(maker.list(4, () => [maker.random.pick(KEYS), field(maker)] as const)),
  ...maker.option("required", () => maker.list(4, () => maker.random.pick(KEYS)), 0.7),
});

function formCase(maker: DomainMaker): readonly [domain.FormSchema, unknown, boolean] {
  const { random } = maker;
  const schema = formSchema(maker);
  const value = () =>
    random.pick(["", random.pick(TEXTS), random.pick(NUMBERS), true, null, ["a", "zip"], ["a", 1], {}]);
  const fitting = (type: string) =>
    ({ string: random.pick(["", ...TEXTS]), number: 7, integer: 1, boolean: false, array: ["zip"] })[type];
  const given = Object.entries(schema.properties)
    .filter(() => random.chance(0.8))
    .map(([key, { type }]) => [key, random.chance(0.8) ? fitting(type) : value()] as const);
  const extra = maker.maybe(() => [["other", value()] as const], 0.1) ?? [];
  const input = random.chance(0.05) ? random.pick([null, [], "a"]) : Object.fromEntries([...given, ...extra]);
  return [schema, input, random.chance(0.3)];
}

function probe(maker: DomainMaker): readonly [Uint8Array, readonly domain.ContentCandidate<string>[]] {
  const { random } = maker;
  const head = Uint8Array.from({ length: random.pick([0, 4, 8, 150, 250, 300]) }, () => 0x61);
  for (let left = random.below(5); left > 0 && head.length > 0; left -= 1)
    head[random.below(Math.min(head.length, 6))] = random.pick([
      0x47, 0x50, 0x01, 0x7f, 0x09, 0x1b, 0x00, 0xff,
    ]);
  const magic = (): domain.MagicBytes => {
    const offset = random.below(4);
    const own = head.slice(offset, offset + random.below(3));
    return { offset, bytes: random.chance(0.8) ? own : Uint8Array.of(0x47) };
  };
  const rule = (): domain.ContentRule =>
    random.chance(0.3)
      ? { kind: "text", priority: random.below(3) }
      : { kind: "magic", magic: [magic(), ...maker.list(1, magic)], priority: random.below(3) };
  const candidates = ["ts", "typescript", "zip"].map((id) => ({ id, rules: maker.list(2, rule) }));
  return [head, candidates];
}
