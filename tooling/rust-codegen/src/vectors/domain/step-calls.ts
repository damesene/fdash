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
      "stepIntent",
      many("intents", (maker) => [entry(maker), maker.maybe(() => entry(maker)) ?? null] as const),
      ([source, replaced]) => domain.stepIntent(source, replaced ?? undefined),
    ),
    domainCalls("resume", many("resumes", resumed, 4), ([intent, target, source]) => ({
      landed: domain.stepLanded(intent, target ?? undefined, source ?? undefined),
      renamed: target !== null && domain.wasRenamed(intent, target, source ?? undefined),
      unchanged: target !== null && domain.isUnchanged(intent.source, target),
    })),
  ];
}

/** A ref as it is made, or a text that is none. */
function recordedRef(maker: DomainMaker): domain.StepRef {
  const { random } = maker;
  const ref = domain.stepRef(
    random.below(12),
    maker.list(3, () => maker.name()),
  );
  if (random.chance(0.6)) return ref;
  const broken = [
    "",
    ":",
    "x",
    "3",
    "x:a",
    "-1:a",
    "+1:a",
    " 1:a",
    "007:a",
    "1:a//b",
    "1:a/",
    "1:%zz",
    "1:%61",
    "1:a:b",
    "1:..",
    "1:a\nb",
  ];
  return random.pick([...broken, `${ref}/`, `${ref}%`]) as domain.StepRef;
}

/** A step of the plan a failed run recorded; now and then with a ref nothing can read. */
export function recordedStep(maker: DomainMaker, operations: number): domain.RecordedStep {
  const { random } = maker;
  const index = random.below(operations + 1);
  const ref = random.chance(0.8)
    ? domain.stepRef(
        index,
        maker.list(2, () => maker.name()),
      )
    : recordedRef(maker);
  if (random.chance(0.2)) return { ref, status: random.pick(["done", "skipped"] as const) };
  return { ref, status: "started", target: maker.path(), intent: begunIntent(maker, entry(maker)) };
}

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
    ...maker.option("born", () => random.pick(["t1", "t1", "t2"])),
  };
}

function begunIntent(maker: DomainMaker, before: domain.Entry): domain.StepIntent {
  return {
    source: domain.itemMark(before),
    ...maker.option("lookalike", () => true as const, 0.3),
    ...maker.option("emptied", () => true as const, 0.1),
    ...maker.option("copied", () => true as const, 0.2),
  };
}

type Resumed = readonly [domain.StepIntent, domain.Entry | null, domain.Entry | null];

function resumed(maker: DomainMaker): Resumed {
  const before = entry(maker);
  const intent = begunIntent(maker, before);
  const found = () => (maker.random.chance(0.5) ? before : entry(maker));
  return [intent, maker.maybe(found, 0.9) ?? null, maker.maybe(found) ?? null];
}
