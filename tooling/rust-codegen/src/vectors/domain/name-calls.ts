import { join } from "node:path";
import { pathToFileURL } from "node:url";
import * as domain from "@fdash-app/domain";
import { REPOSITORY_ROOT } from "../../sources.ts";
import type { Calls } from "../lines.ts";
import { type DomainMaker, NAME_PIECES } from "./maker.ts";
import { domainCalls, type Many } from "./plain.ts";

type Vector = readonly [string, string, boolean];
const file = pathToFileURL(join(REPOSITORY_ROOT, "packages/domain/src/name-filter.vectors.ts")).href;
const { NAME_FILTER_VECTORS } = (await import(file)) as { NAME_FILTER_VECTORS: readonly Vector[] };

/** Names, ids and what is decided by a name alone. */
export function nameCalls(many: Many): Calls[] {
  return [
    domainCalls("parseEntryName", many("texts", nameText, 3), (text) => {
      const name = domain.parseEntryName(text);
      return name.ok ? { name: name.value, ...about(name.value) } : name;
    }),
    domainCalls(
      "entryNameFromBytes",
      many("bytes", (maker) => maker.bytes()),
      domain.entryNameFromBytes,
    ),
    domainCalls("displayName", many("display", nameText), domain.displayName),
    domainCalls(
      "numberedName",
      many("numbered", (maker) => [maker.name(), 2 + maker.random.below(20)] as const),
      ([name, number]) => domain.numberedName(name, number),
    ),
    domainCalls("nameRules", [...shortNames(), ...many("rules", nameAndRules, 6)], ([name, rules]) => ({
      problem: domain.nameProblem(name, rules) ?? null,
      safe: domain.safeName(name, rules),
      device: domain.isWindowsDeviceName(name),
    })),
    domainCalls(
      "matchesNameFilter",
      [...filterVectors(), ...many("filter", nameAndQuery, 3)],
      ([name, query]) => domain.matchesNameFilter(name, query),
    ),
    ...idCalls(many),
    ...temporaryNames(many),
  ];
}

const about = (name: domain.EntryName) => ({
  bytes: domain.entryNameToBytes(name),
  escaped: domain.hasEscapedBytes(name),
  hidden: domain.isHiddenName(name),
  stem: domain.splitExtension(name).stem,
});

const nameText = ({ random }: DomainMaker): string =>
  random.text(random.below(5), [...NAME_PIECES, "\u0000", "\ud800", "\udc00", "\udc7f", "\udcc3\udca9"]);

const nameAndRules = (maker: DomainMaker): [domain.EntryName, domain.NameRules] => {
  const { random } = maker;
  const pieces = [...NAME_PIECES, "long name ", "0123456789"];
  const name = domain.parseEntryName(random.text(1 + random.below(random.chance(0.5) ? 9 : 3), pieces));
  return [
    name.ok ? name.value : maker.name(),
    {
      charset: random.pick(["posix", "windows"]),
      requiresUtf8: random.chance(0.5),
      maxLength: random.pick([1, 3, 5, 8, 12, 20, 255]),
    },
  ];
};

/** Limits a suggestion meets only by giving up its extension or its first character. */
const shortNames = () =>
  (
    [
      ["\u{1F300}.a\uD7B00a \u{11800}", "posix", 13],
      ["\u{1F300}\u{1F300}.abcdefgh", "posix", 13],
      ["\u{1F300}.txt", "posix", 3],
      ["\u{1F300}\u{1F300}", "windows", 1],
      ["CONSOLE.txt", "windows", 7],
      ["..abc", "posix", 2],
    ] as const
  ).map(
    ([text, charset, maxLength]) =>
      [text as domain.EntryName, { charset, requiresUtf8: true, maxLength }] as const,
  );

const filterVectors = () => NAME_FILTER_VECTORS.map(([name, query]) => [name, query] as const);

const FILTER_PIECES = [
  "a",
  "A",
  "b",
  "B",
  "my",
  "My",
  "XML",
  "é",
  "E\u0301",
  "Č",
  "\u0301",
  "ﬁ",
  "İ",
  "Σ",
  "ǅ",
  "ª",
  "Ⅳ",
  "ⓐ",
  "Ⓑ",
  "²",
  "7",
  "42",
  "٣",
  "中",
  "한",
  "-",
  "_",
  ".",
  "\u0007",
];
const SPACES = [" ", "  ", "\u00a0", "\ufeff", "\u0085"];

/** A name, and a query made of pieces of it or of others. */
const nameAndQuery = ({ random }: DomainMaker): readonly [string, string] => {
  const parts = Array.from({ length: 1 + random.below(5) }, () => random.pick(FILTER_PIECES));
  const gap = random.chance(0.6) ? random.pick(SPACES) : "";
  const own = parts.filter(() => random.chance(0.6));
  const terms = random.chance(0.7) ? own : [random.pick(FILTER_PIECES), ...own];
  return [parts.join(random.chance(0.2) ? " " : ""), `${terms.join(gap)}${random.chance(0.1) ? gap : ""}`];
};

const ID_PIECES = ["a", "z9", "-", "_", ".", "A", "0", "é", "/", "abcdefghijklmnop"];

function idCalls(many: Many): Calls[] {
  const parsers = {
    parseRootId: domain.parseRootId,
    parseProviderId: domain.parseProviderId,
    parseJobId: domain.parseJobId,
    parsePlanId: domain.parsePlanId,
    parseUserId: domain.parseUserId,
    parsePluginId: domain.parsePluginId,
  };
  const edges = ["", "a".repeat(32), "a".repeat(33), "a".repeat(64), "a".repeat(65), "a.b", "a\n"];
  const long = `${"a".repeat(64)}.${"b".repeat(64)}`;
  return Object.entries(parsers).map(([name, parse]) => {
    const texts = many(name, ({ random }) => random.text(1 + random.below(5), ID_PIECES));
    return domainCalls(name, [...edges, long, `${long}b`, ...texts], (text) => parse(text));
  });
}

const PARTIAL_NAMES = ["7", "7-0", "", "-", "7-", "-7", "7-x", "x-7", "7-0-1", "7 "].map(
  (numbers) => `.fdash-partial-job-1-${numbers}`,
);

function temporaryNames(many: Many): Calls[] {
  const job = "job-1" as domain.JobId;
  const temporary = ({ random }: DomainMaker) =>
    random.pick([".fdash-partial-", ".fdash-upload-", ".fdash-"]) +
    random.text(random.below(4), ["job-1", "-", "7", "12", "x", "_", "é"]);
  const located = (maker: DomainMaker) => {
    const target = maker.path();
    const near = maker.random.pick([target, target.parent() ?? target, maker.path()]);
    const partial = maker.random.chance(0.9) ? near.child(maker.smallName()) : near;
    return [partial, target, maker.random.pick(["file", "directory"] as const)] as const;
  };
  return [
    domainCalls("partialFileName", [[7], [7, 0], [0, 12]] as const, ([seq, part]) =>
      domain.partialFileName(job, seq, part),
    ),
    domainCalls("isPartialFileFor", [...PARTIAL_NAMES, ...many("partial", temporary)], (name) =>
      domain.isPartialFileFor(
        domain.VfsPath.root("media" as domain.RootId).child(name as domain.EntryName),
        job,
      ),
    ),
    domainCalls("isPartialLocationAllowed", many("locations", located, 2), ([partial, target, kind]) =>
      domain.isPartialLocationAllowed(partial, target, kind),
    ),
    domainCalls("isUploadTempFileName", many("upload names", temporary), domain.isUploadTempFileName),
  ];
}
