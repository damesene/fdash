import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { type TestedCore, useTestedCore } from "../harness/core.ts";
import { at, submitOperations, type TestOperation } from "../harness/operations.ts";
import { currentSeed, type Random, randomFrom } from "../harness/random.ts";
import { inMedia, jobIn, makePlan, resume, retry, stopped, submit, succeeded } from "../harness/requests.ts";
import { until } from "../harness/until.ts";

const ROUNDS = 16;
const MAX_KILLS = 3;
/** About as many file calls as a core makes for a small file, so most kills come before the job ends. */
const CALLS_PER_FILE = 6;
const PARTIAL = /\.fdash-/;

/** Contents by the path below a folder, with `/` between the names. */
type Tree = Record<string, string>;

interface Round {
  readonly type: "copy" | "move";
  readonly policy: "overwrite" | "skip" | "rename";
  readonly target: "media" | "other";
  readonly operations: "one for the folder" | "one per file";
  readonly originals: Tree;
  /** What is in the target before. */
  readonly existing: Tree;
  readonly kills: readonly { readonly victim: "server" | "worker"; readonly atCall: number }[];
}

function randomRound(random: Random): Round {
  const originals: Tree = {};
  const existing: Tree = {};
  const files = 5 + random.below(60);
  for (let index = 0; index < files; index += 1) {
    const path = `${random.oneOf(["", "a/", "a/b/"])}f${index}.txt`;
    // Some are written in several parts, so a kill meets them half written.
    originals[path] = `original ${index} `.repeat(random.oneIn(8) ? 100_000 : 1);
    if (random.oneIn(4)) existing[path] = `existing ${index}`;
  }
  return {
    type: random.oneOf(["copy", "move"]),
    policy: random.oneOf(["overwrite", "skip", "rename"]),
    target: random.oneOf(["media", "other"]),
    operations: random.oneOf(["one for the folder", "one per file"]),
    originals,
    existing,
    kills: Array.from({ length: 1 + random.below(MAX_KILLS) }, (_, kill) => ({
      victim: random.oneOf(["server", "worker"]),
      // The first always comes: no job makes fewer calls than it has files.
      atCall: 1 + random.below(kill === 0 ? files : files * CALLS_PER_FILE),
    })),
  };
}

const numbered = (path: string) => path.replace(".txt", " (2).txt");

/**
 * What source and target hold when the job is through, however often it was killed. `leftOut` are the files
 * it skipped.
 */
function outcome(
  { type, policy, originals, existing }: Round,
  leftOut: (path: string) => boolean,
): { source: Tree; target: Tree } {
  const source: Tree = {};
  const target: Tree = { ...existing };
  for (const [path, content] of Object.entries(originals)) {
    const isTaken = path in existing;
    const isSkipped = isTaken && leftOut(path);
    if (type === "copy" || isSkipped) source[path] = content;
    if (!isSkipped) target[isTaken && policy === "rename" ? numbered(path) : path] = content;
  }
  return { source, target };
}

async function write(folder: string, tree: Tree): Promise<void> {
  await mkdir(folder, { recursive: true });
  for (const [path, content] of Object.entries(tree)) {
    await mkdir(dirname(join(folder, path)), { recursive: true });
    await writeFile(join(folder, path), content);
  }
}

async function read(folder: string): Promise<Tree> {
  const tree: Tree = {};
  // Gone when the whole folder was moved.
  const entries = await readdir(folder, { recursive: true, withFileTypes: true }).catch(() => []);
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const file = join(entry.parentPath, entry.name);
    const path = file.slice(folder.length + 1).replaceAll("\\", "/");
    tree[path] = await readFile(file, "utf8");
  }
  return tree;
}

/** Long contents would fill the report of a failure. */
const brief = (tree: Tree) =>
  Object.fromEntries(
    Object.entries(tree).map(([path, text]) => [path, `${text.slice(0, 20)} (${text.length})`]),
  );

/** Nothing is lost, half written or overwritten against the policy, wherever the job was cut off. */
function expectNothingLost(round: Round, source: Tree, target: Tree): void {
  const { originals, existing, policy, type } = round;
  const problems: string[] = [];
  for (const [path, content] of Object.entries(originals)) {
    const placed = path in existing && policy === "rename" ? numbered(path) : path;
    const isKept = source[path] === content;
    if (!isKept && (type === "copy" || target[placed] !== content)) problems.push(`lost: ${path}`);
    if (path in source && !isKept) problems.push(`changed: ${path}`);
    if (path in existing && target[path] !== existing[path]) {
      if (policy !== "overwrite") problems.push(`overwritten: ${path}`);
      else if (target[path] !== content) problems.push(`half overwritten: ${path}`);
    }
  }
  for (const [path, content] of Object.entries(target)) {
    const original = originals[path] ?? originals[path.replace(" (2)", "")];
    if (content !== original && content !== existing[path]) problems.push(`unknown content: ${path}`);
  }
  expect(problems).toEqual([]);
}

describe("jobs killed at random file calls", { timeout: 60_000 }, () => {
  const core = useTestedCore({
    plugins: true,
    workerDisk: true,
    roots: [{ id: "media" }, { id: "other" }],
  });
  const seed = currentSeed();

  /** Both folders once the partial files of a killed job are gone. */
  async function foldersOf(name: string, target: string): Promise<{ source: Tree; target: Tree }> {
    const folders = [join(core().media, name), join(core().root(target), `${name}-out`)] as const;
    const both = async () => ({ source: await read(folders[0]), target: await read(folders[1]) });
    const isClean = (trees: { source: Tree; target: Tree }) =>
      ![...Object.keys(trees.source), ...Object.keys(trees.target)].some((path) => PARTIAL.test(path));
    return until(both, isClean);
  }

  it.each(Array.from({ length: ROUNDS }, (_, index) => index))(
    `lose and overwrite nothing and end as if nothing happened (FDASH_TEST_SEED=${seed}, round %i)`,
    async (index) => {
      // Of its own for each round, so `-t "round 7"` repeats one alone.
      const round = randomRound(randomFrom(seed + index));
      const name = `round${index}`;
      await write(join(core().media, name), round.originals);
      await write(join(core().root(round.target), `${name}-out`), round.existing);

      let id: string | undefined;
      let kills = 0;
      for (const { victim, atCall } of round.kills) {
        await core().disk.holdAt(
          { stopAtCall: String(atCall) },
          {
            dir: dirname(core().media),
            ...(round.target === "other" ? { apart: core().root("other") } : {}),
          },
        );
        id = await goOn(core(), id, round, name);
        const held = await heldOrEnded(core(), id);
        if (held === "ended") break;
        kills += 1;
        if (victim === "server") await core().kill();
        await core().disk.killHeld();
        if (victim === "server") {
          await core().startAgain();
          await jobIn(core(), id, "interrupted");
          await untilCleanedUp(core(), `${name}-${kills}`);
        } else await jobIn(core(), id, "failed");
        const left = await foldersOf(name, round.target);
        expectNothingLost(round, left.source, left.target);
      }
      expect(kills).toBeGreaterThan(0);
      await core().disk.setFaults(round.target === "other" ? { apart: core().root("other") } : undefined);
      if (id === undefined || !(await hasSucceeded(core(), id))) id = await goOn(core(), id, round, name);
      succeeded(await stopped(core(), id));
      const ended = await foldersOf(name, round.target);
      // A retry with the policy `rename` skips what is there instead of numbering it once more (domain
      // `retryConflictPolicy`): a file has its number from before the kill, or it stays where it was.
      const wasRetried = round.kills.slice(0, kills).some(({ victim }) => victim === "worker");
      const expected = outcome(
        round,
        (path) =>
          round.policy === "skip" ||
          (round.policy === "rename" && wasRetried && !(numbered(path) in ended.target)),
      );
      expect(brief(ended.target)).toEqual(brief(expected.target));
      expect(brief(ended.source)).toEqual(brief(expected.source));
      expectNothingLost(round, ended.source, ended.target);
    },
  );
});

const hasSucceeded = async (core: TestedCore, id: string) =>
  (await jobIn(core, id, "succeeded", "failed", "interrupted")).status === "succeeded";

/** Starts the job, or lets it go on after a kill; answers the id of the job that runs now. */
async function goOn(core: TestedCore, id: string | undefined, round: Round, name: string): Promise<string> {
  if (id === undefined) return (await submitOperations(core, operationsOf(round, name), round.policy)).id;
  const { status } = await jobIn(core, id, "failed", "interrupted");
  return status === "failed" ? (await retry(core, id)).id : (await resume(core, id)).id;
}

function operationsOf({ type, target, operations, originals }: Round, name: string): TestOperation[] {
  const transfer = (...names: string[]): TestOperation => ({
    type,
    from: at("media", name, ...names),
    to: at(target, `${name}-out`, ...names),
  });
  if (operations === "one for the folder") return [transfer()];
  // The folders of the files must be there.
  return [
    { type: "mkdir", path: at(target, `${name}-out`, "a") },
    { type: "mkdir", path: at(target, `${name}-out`, "a", "b") },
    ...Object.keys(originals).map((path) => transfer(...path.split("/"))),
  ];
}

/** Whether the job reached the call it is held at. */
function heldOrEnded(core: TestedCore, id: string): Promise<"held" | "ended"> {
  return Promise.race([
    core.disk.untilHeld().then(() => "held" as const),
    stopped(core, id).then(() => "ended" as const),
  ]);
}

/** The start removes what killed jobs left before it runs a job, so one that ends tells that it is through. */
async function untilCleanedUp(core: TestedCore, name: string): Promise<void> {
  const { id } = await makePlan(core, "mkdir", { parent: inMedia(), name: `after-${name}` });
  succeeded(await stopped(core, (await submit(core, id)).id));
}
