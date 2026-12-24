import * as domain from "@fdash-app/domain";
import type { Calls } from "../lines.ts";
import type { DomainMaker } from "./maker.ts";
import { domainCalls, type Many } from "./plain.ts";

/** Steps and what a resumed job decides from its records. */
export function stepCalls(many: Many): Calls[] {
  return [
    domainCalls(
      "stepRef",
      many("refs", (maker) => [maker.random.below(12), maker.list(3, () => maker.name())] as const),
      ([index, relative]) => domain.stepRef(index, relative),
    ),
    domainCalls(
      "parseStepRef",
      [...BROKEN_REFS, ...many("read refs", readRef)],
      (ref) => domain.parseStepRef(ref) ?? null,
    ),
    domainCalls(
      "endedOutcome",
      many("ended", ended, 2),
      ([step, begun]) => domain.endedOutcome(step, begun ?? undefined) ?? null,
    ),
    domainCalls("stepIntent", [...REPEATED, ...many("intents", intended, 3)], ([source, replaced, now]) =>
      domain.stepIntent(source, replaced ?? undefined, now),
    ),
    domainCalls("resume", many("resumes", resumed, 8), ([intent, target, source]) => ({
      landed: domain.stepLanded(intent, target ?? undefined, source ?? undefined),
      renamed: target !== null && domain.wasRenamed(intent, target, source ?? undefined),
      unchanged: target !== null && domain.isUnchanged(intent.source, target),
      marked: target !== null && domain.isMarkedItem(intent.source, target),
      other: target !== null && domain.mayBeOtherItem(intent.source, target),
      gone: target !== null && domain.mayHaveGone(intent, target),
    })),
    domainCalls("likeness", many("likenesses", likeness, 4), ([before, now]) => ({
      copied: domain.looksCopied(before, now),
      same: domain.isSameItem(before, now),
    })),
  ];
}

const BROKEN_REFS = [
  ...["", ":", "x", "3", "x:a", "-1:a", "+1:a", " 1:a", "007:a", "1:a//b", "1:a/", "1:/a", "1:%zz", "1:%61"],
  ...["1:a:b", "1:.", "1:..", "1:a\nb", "1:a%", "1:"],
] as domain.StepRef[];

function readRef(maker: DomainMaker): domain.StepRef {
  const ref = domain.stepRef(
    maker.random.below(12),
    maker.list(3, () => maker.name()),
  );
  return `${ref}${maker.random.pick(["", "", "", "/", "%"])}` as domain.StepRef;
}

function ended(maker: DomainMaker): readonly [domain.JobStep, domain.StepIntent | null] {
  const { random } = maker;
  const step: domain.JobStep = {
    seq: random.below(9),
    operationIndex: 1,
    ref: domain.stepRef(1, []),
    ...maker.option("source", () => maker.path()),
    ...maker.option("target", () => maker.path(), 0.7),
    status: random.pick(["done", "done", "skipped", "failed"]),
    bytes: random.below(9),
  };
  return [step, maker.maybe(() => begunIntent(maker, entry(maker)), 0.7) ?? null];
}

type Intended = readonly [domain.Entry, domain.Entry | null, number];

function intended(maker: DomainMaker): Intended {
  return [entry(maker), maker.maybe(() => entry(maker)) ?? null, NOW];
}

const NOW = 1_700_000_000_000;

/** Creation times around the edges of what may repeat (`StepIntent.weak`). */
const REPEATED: readonly Intended[] = [
  ...["1699999998000000000", "1699999998000000001", "1699999997999999999", "1700000060000000001"],
  ...["1600000000010000000", "1600000000011000000", "1600000000010000100", "0", "1", "007"],
  ...["", "x", "-1", "+1", " 1", "1.5", "99999999999999999999999999999999999999999999999999"],
].map((born) => [
  {
    path: domain.VfsPath.fromSegments("media" as domain.RootId, ["a" as domain.EntryName]),
    name: "a" as domain.EntryName,
    kind: "file",
    size: 5,
    mtimeMs: 1_000,
    isHidden: false,
    born,
  },
  null,
  NOW,
]);

const ON_FAT = "1600000000010000000";
const ELSEWHERE = "1600000000010000001";

/** Few values, so that items look alike often. */
function entry(maker: DomainMaker): domain.Entry {
  const { random } = maker;
  const path = domain.VfsPath.fromSegments("media" as domain.RootId, ["a" as domain.EntryName]);
  return {
    path,
    name: "a" as domain.EntryName,
    kind: random.pick(["file", "file", "file", "directory", "symlink", "other"]),
    mtimeMs: random.pick([-1_000, 1_000, 1_000, 1_001, 3_000, 3_001]),
    isHidden: false,
    ...maker.option("size", () => random.pick([5, 5, 6]), 0.8),
    ...maker.option("identity", () => random.pick(["1:1", "1:1", "1:2"]), 0.7),
    ...maker.option("born", () => random.pick(["t1", "t1", "t2", ON_FAT, ON_FAT, ELSEWHERE]), 0.7),
    ...maker.option("bornUncertain", () => true as const),
  };
}

function begunIntent(maker: DomainMaker, before: domain.Entry): domain.StepIntent {
  return {
    source: domain.itemMark(before),
    ...maker.option("lookalike", () => true as const, 0.3),
    ...maker.option("emptied", () => true as const, 0.1),
    ...maker.option("copied", () => true as const, 0.2),
    ...maker.option("weak", () => true as const, 0.4),
  };
}

function likeness(maker: DomainMaker): readonly [domain.Entry, domain.Entry] {
  const linked = () => ({
    ...entry(maker),
    ...maker.option("symlink", () => maker.option("target", () => maker.random.pick(LINKED)), 0.8),
  });
  const before = linked();
  return [before, maker.random.chance(0.3) ? before : linked()];
}

const LINKED = ["a", "b"].map((name) =>
  domain.VfsPath.fromSegments("media" as domain.RootId, [name as domain.EntryName]),
);

type Resumed = readonly [domain.StepIntent, domain.Entry | null, domain.Entry | null];

function resumed(maker: DomainMaker): Resumed {
  const before = entry(maker);
  const intent = begunIntent(maker, before);
  const found = () => (maker.random.chance(0.5) ? before : entry(maker));
  return [intent, maker.maybe(found, 0.9) ?? null, maker.maybe(found) ?? null];
}
