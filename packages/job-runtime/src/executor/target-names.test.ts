import type { ConflictAnswer, JobQuestion } from "@fdash-app/application";
import { FakeClock, InMemoryRootRegistry, InMemoryVfs, testPath as p } from "@fdash-app/application/testing";
import {
  createPlan,
  entryNameFromBytes,
  type JobId,
  type JobStep,
  type NameRules,
  type Operation,
  type PlanId,
  unwrap,
} from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import { executePlan } from "./plan-executor.ts";
import type { ExecutionReporter } from "./types.ts";

const smb: NameRules = { charset: "windows", requiresUtf8: true, maxLength: 255 };

/** A Linux root with names an SMB share refuses, and an SMB-like target root (G45). */
function setup(targetRules: NameRules = smb) {
  const clock = new FakeClock(1_000);
  const media = new InMemoryVfs({ rootId: "media" as never, clock })
    .seedFile("/docs/ok.txt", "ok", 500)
    .seedFile("/docs/what?.txt", "q", 500)
    .seedFile("/docs/bad%3Adir/inner.txt", "in", 500)
    .seedFile("/docs/CON", "con", 500);
  const share = new InMemoryVfs({
    rootId: "share" as never,
    clock,
    deviceId: "nas",
    capabilities: { nameRules: targetRules },
  });
  return { clock, media, share, roots: new InMemoryRootRegistry([media, share]) };
}

async function run(
  env: ReturnType<typeof setup>,
  operations: Operation[],
  answers: (ConflictAnswer | undefined)[],
) {
  const questions: Omit<JobQuestion, "questionId">[] = [];
  const steps: JobStep[] = [];
  /** Whether anything had been written when each question was asked. */
  const writtenAtQuestion: number[] = [];
  const queue = [...answers];
  const reporter: ExecutionReporter = {
    progress: () => undefined,
    stepStarted: () => undefined,
    stepDone: (step) => steps.push(step),
    stepsIntended: async () => undefined,
    ask: async (question) => {
      questions.push(question);
      writtenAtQuestion.push(steps.filter((step) => step.status === "done").length);
      const answer = queue.shift();
      return answer === undefined ? undefined : { ...answer };
    },
    warn: () => undefined,
  };
  const outcome = await executePlan({
    jobId: "job-1" as JobId,
    plan: createPlan({
      id: "plan-1" as PlanId,
      title: "Test",
      origin: { kind: "core" },
      operations,
      conflictPolicy: "ask",
    }),
    roots: env.roots,
    recordedSteps: new Map(),
    continues: false,
    signal: { aborted: false, addEventListener: () => undefined, removeEventListener: () => undefined },
    reporter,
    clock: env.clock,
    verifyChecksum: false,
  });
  return { outcome, questions, steps, writtenAtQuestion };
}

const answer = (resolution: "skip" | "rename", applyToAll = false): ConflictAnswer => ({
  questionId: "q",
  resolution,
  applyToAll,
});

async function names(vfs: InMemoryVfs, path: string): Promise<string[]> {
  const listing = await vfs.list(p(path));
  return listing.ok ? listing.value.entries.map((entry) => entry.name as string).sort() : [];
}

describe("names the target root cannot store (G45)", () => {
  it("asks about each one in the scan phase, before any byte is written, and applies the answers", async () => {
    const env = setup();
    const { outcome, questions, writtenAtQuestion, steps } = await run(
      env,
      [{ type: "copy", from: p("/media/docs"), to: p("/share/docs") }],
      [answer("rename"), answer("skip"), answer("rename")],
    );
    expect(outcome.status).toBe("succeeded");
    // In listing order: each item's name is asked about when the scan reaches it.
    expect(questions).toEqual([
      expect.objectContaining({ source: p("/media/docs/what?.txt"), suggestedName: "what_.txt" }),
      expect.objectContaining({ source: p("/media/docs/bad%3Adir"), problem: "reservedCharacter" }),
      {
        kind: "invalidName",
        source: p("/media/docs/CON"),
        target: p("/share/docs/CON"),
        problem: "reservedName",
        suggestedName: "_CON",
      },
    ]);
    expect(writtenAtQuestion).toEqual([0, 0, 0]);
    expect(await names(env.share, "/share/docs")).toEqual(["_CON", "ok.txt", "what_.txt"]);
    // Names are kept as they are on the source and in the step refs; the skipped folder is a step.
    expect(steps.find((step) => step.ref === "0:bad%3Adir")).toMatchObject({ status: "skipped" });
    expect(steps.filter((step) => step.status === "done").map((step) => step.target?.toString())).toEqual(
      expect.arrayContaining(["/share/docs/_CON", "/share/docs/what_.txt", "/share/docs/ok.txt"]),
    );
  });

  it("answers all remaining names at once with apply to all", async () => {
    const env = setup();
    const { outcome, questions } = await run(
      env,
      [{ type: "copy", from: p("/media/docs"), to: p("/share/docs") }],
      [answer("rename", true)],
    );
    expect(outcome.status).toBe("succeeded");
    expect(questions).toHaveLength(1);
    expect(await names(env.share, "/share/docs")).toEqual(["_CON", "bad_dir", "ok.txt", "what_.txt"]);
    expect(await names(env.share, "/share/docs/bad_dir")).toEqual(["inner.txt"]);
  });

  it("cancels the job without writing anything when the question is not answered", async () => {
    const env = setup();
    const { outcome } = await run(
      env,
      [{ type: "copy", from: p("/media/docs"), to: p("/share/docs") }],
      [undefined],
    );
    expect(outcome.status).toBe("cancelled");
    expect(await names(env.share, "/share")).toEqual([]);
  });

  it("asks about the target of a move across devices and keeps a skipped source", async () => {
    const env = setup();
    const { outcome } = await run(
      env,
      [{ type: "move", from: p("/media/docs/what?.txt"), to: p("/share/what?.txt") }],
      [answer("skip")],
    );
    expect(outcome.status).toBe("succeeded");
    expect(await names(env.share, "/share")).toEqual([]);
    expect(await names(env.media, "/media/docs")).toContain("what?.txt");
  });

  it("finds names that are not UTF-8 on a root that requires it, and none on a POSIX root", async () => {
    const env = setup();
    const raw = unwrap(entryNameFromBytes(Uint8Array.from([0x61, 0xff])));
    env.media.seedFile(p("/media/raw").child(raw).pathText, "x", 500);
    const asked = await run(
      env,
      [{ type: "copy", from: p("/media/raw"), to: p("/share/raw") }],
      [answer("rename")],
    );
    expect(asked.questions).toEqual([expect.objectContaining({ problem: "notUtf8", suggestedName: "a_" })]);
    expect(await names(env.share, "/share/raw")).toEqual(["a_"]);
    const posix = setup({ charset: "posix", requiresUtf8: false, maxLength: 255 });
    posix.media.seedFile(p("/media/raw").child(raw).pathText, "x", 500);
    const quiet = await run(posix, [{ type: "copy", from: p("/media/docs"), to: p("/share/docs") }], []);
    expect(quiet.questions).toEqual([]);
    expect(quiet.outcome.status).toBe("succeeded");
  });

  it("fails a name the plan gives itself with INVALID_NAME before writing", async () => {
    const env = setup();
    const { outcome } = await run(
      env,
      [
        { type: "copy", from: p("/media/docs/ok.txt"), to: p("/share/ok.txt") },
        { type: "mkdir", path: p("/share/a|b") },
      ],
      [],
    );
    expect(outcome).toMatchObject({ status: "failed", error: { code: "INVALID_NAME" } });
    expect(await names(env.share, "/share")).toEqual([]);
  });
});
