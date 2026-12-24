import * as domain from "@fdash-app/domain";
import type { Calls } from "../lines.ts";
import { changeCase, type DomainMaker } from "./maker.ts";
import { domainCalls, type Many } from "./plain.ts";

const { VfsPath } = domain;

/** The text form of paths and how paths relate. */
export function pathCalls(many: Many): Calls[] {
  return [
    domainCalls(
      "encodeSegment",
      many("encode", (maker) => maker.name()),
      domain.encodeSegment,
    ),
    domainCalls("decodeSegment", many("decode", segmentText, 2), domain.decodeSegment),
    domainCalls("parseText", [deep(8), deep(9), ...many("parse", pathText, 3)], (text) => {
      const path = VfsPath.parseText(text);
      return path.ok ? about(path.value) : path;
    }),
    domainCalls(
      "resolveText",
      many("resolve", (maker) => [maker.path(), segmentsText(maker)] as const, 2),
      ([path, text]) => path.resolveText(text),
    ),
    domainCalls("mountRoot", many("mounts", mount), VfsPath.mountRoot),
    domainCalls("pathRelation", many("relations", twoPaths, 3), ([a, b, caseSensitive]) => ({
      equals: a.equals(b),
      contains: a.contains(b),
      isAncestorOf: a.isAncestorOf(b),
      relativeSegments: a.relativeSegments(b) ?? null,
      pathContains: domain.pathContains(a, b, caseSensitive),
      pathKey: domain.pathKey(a, caseSensitive),
    })),
  ];
}

function about(path: domain.VfsPath) {
  return {
    text: path,
    rootId: path.rootId,
    rootKey: path.rootKey,
    rootPath: path.rootPath,
    segments: path.segments,
    pathText: path.pathText,
    name: path.name ?? null,
    parent: path.parent() ?? null,
    isRoot: path.isRoot,
    mountDepth: path.mountDepth,
    mountChain: domain.mountChain(path),
    lineage: domain.pathLineage(path),
  };
}

const deep = (levels: number) => `/media/a.zip${"//x.y:/b.zip".repeat(levels)}`;

const SEGMENT_PIECES = [
  "a",
  "é",
  "%",
  "%2F",
  "%2f",
  "%3A",
  "%41",
  "%FF",
  "%C3",
  "%A9",
  "%00",
  ".",
  ":",
  "😀",
  "\u0001",
];
const segmentText = ({ random }: DomainMaker) => random.text(random.below(5), SEGMENT_PIECES);
const segmentsText = (maker: DomainMaker) =>
  maker.random.chance(0.4)
    ? maker.path().pathText
    : maker.random.text(maker.random.below(5), ["/", "/", ...SEGMENT_PIECES]);

const TEXT_PIECES = [
  "/",
  "/",
  "//",
  ":",
  ":/",
  "media",
  "a",
  "%",
  "%2F",
  "%2f",
  "acme-zip.zip",
  ".",
  "..",
  "é",
];

/** The text of a path, sometimes with a piece put in or cut out, or a text of pieces. */
function pathText(maker: DomainMaker): string {
  const { random } = maker;
  if (random.chance(0.3)) return random.text(random.below(9), TEXT_PIECES);
  const text = maker.path().toString();
  if (random.chance(0.6)) return text;
  // By characters: a text with half a character cannot come from a URL.
  const characters = [...text];
  characters.splice(random.below(characters.length), random.below(3), random.pick(TEXT_PIECES));
  return characters.join("");
}

const mount = (maker: DomainMaker): domain.MountSpec => ({
  source: maker.path(1),
  providerId: "x.y" as domain.ProviderId,
});

function twoPaths(maker: DomainMaker): readonly [domain.VfsPath, domain.VfsPath, boolean] {
  const { random } = maker;
  const a = maker.path();
  const below = VfsPath.inTree(a, [...a.segments, ...maker.names(2)]);
  const other = random.pick([a, below, changeCase(below), maker.path()]);
  return [...(random.chance(0.8) ? ([a, other] as const) : ([other, a] as const)), random.chance(0.4)];
}
