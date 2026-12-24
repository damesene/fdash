import type { ConflictAnswer, JobQuestion } from "@fdash-app/application";
import { FakeClock, InMemoryRootRegistry, InMemoryVfs, testPath as p } from "@fdash-app/application/testing";
import {
  type ConflictPolicy,
  createPlan,
  type IntendedStep,
  type JobId,
  type JobProgress,
  type JobStep,
  type Operation,
  type PlanId,
  parseEntryName,
  type RecordedStep,
  type StepRef,
  stepRef,
  unwrap,
} from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import { executePlan } from "./plan-executor.ts";
import type { ExecutionReporter } from "./types.ts";

const name = (text: string) => unwrap(parseEntryName(text));
const JOB = "job-1" as JobId;

interface Recorded {
  readonly progress: JobProgress[];
  readonly started: { ref: StepRef; partial?: string }[];
  readonly steps: JobStep[];
  readonly intended: IntendedStep[];
  readonly questions: Omit<JobQuestion, "questionId">[];
  readonly warnings: string[];
}

function setup(options: { capacity?: number; backupDevice?: string } = {}) {
  const clock = new FakeClock(1_000);
  const media = new InMemoryVfs({ rootId: "media" as never, clock, capabilities: { supportsSymlinks: true } })
    .seedFile("/docs/a.txt", "aaaa", 500)
    .seedFile("/docs/sub/b.txt", "bb", 500)
    .seedDir("/empty");
  const backup = new InMemoryVfs({
    rootId: "backup" as never,
    clock,
    deviceId: options.backupDevice ?? "other-disk",
    capabilities: { supportsSymlinks: true },
    ...(options.capacity === undefined ? {} : { capacityBytes: options.capacity }),
  });
  const roots = new InMemoryRootRegistry([media, backup]);
  return { clock, media, backup, roots };
}

async function run(
  env: ReturnType<typeof setup>,
  operations: Operation[],
  options: {
    policy?: ConflictPolicy;
    answers?: (ConflictAnswer | undefined)[];
    recorded?: RecordedStep[];
    signal?: { aborted: boolean };
    verifyChecksum?: boolean;
  } = {},
) {
  const recorded: Recorded = {
    progress: [],
    started: [],
    steps: [],
    intended: [],
    questions: [],
    warnings: [],
  };
  const answers = [...(options.answers ?? [])];
  const signal = {
    get aborted() {
      return options.signal?.aborted ?? false;
    },
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };
  const reporter: ExecutionReporter = {
    progress: (progress) => recorded.progress.push(progress),
    stepStarted: (ref, _current, partial) =>
      recorded.started.push(partial === undefined ? { ref } : { ref, partial: partial.toString() }),
    stepDone: (step) => recorded.steps.push(step),
    stepsIntended: async (steps) => {
      recorded.intended.push(...steps);
    },
    ask: async (question) => {
      recorded.questions.push(question);
      return answers.shift();
    },
    warn: (message) => recorded.warnings.push(message),
  };
  const outcome = await executePlan({
    jobId: JOB,
    plan: createPlan({
      id: "plan-1" as PlanId,
      title: "Test",
      origin: { kind: "core" },
      operations,
      conflictPolicy: options.policy ?? "ask",
    }),
    roots: env.roots,
    recordedSteps: new Map((options.recorded ?? []).map((step) => [step.ref, step])),
    continues: false,
    signal,
    reporter,
    clock: env.clock,
    verifyChecksum: options.verifyChecksum ?? false,
  });
  return { outcome, recorded };
}

async function text(vfs: InMemoryVfs, path: string): Promise<string | undefined> {
  const source = await vfs.read(p(path));
  if (!source.ok) return undefined;
  const chunks: Uint8Array[] = [];
  for await (const chunk of source.value) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

describe("executePlan", () => {
  it("copies a folder tree to another root through partial files, preserving mtime", async () => {
    const env = setup();
    const { outcome, recorded } = await run(env, [
      { type: "copy", from: p("/media/docs"), to: p("/backup/docs") },
    ]);
    expect(outcome.status).toBe("succeeded");
    expect(await text(env.backup, "/backup/docs/a.txt")).toBe("aaaa");
    expect(await text(env.backup, "/backup/docs/sub/b.txt")).toBe("bb");
    expect(unwrap(await env.backup.stat(p("/backup/docs/a.txt"))).mtimeMs).toBe(500);
    expect(await text(env.media, "/media/docs/a.txt")).toBe("aaaa");
    const fileStarts = recorded.started.filter((started) => started.partial !== undefined);
    expect(fileStarts.map((started) => started.partial)).toEqual([
      // Two markers show whether the target is inside the source, then the files come.
      "/backup/.fdash-partial-job-1-1",
      "/backup/docs/.fdash-partial-job-1-2",
      "/backup/docs/.fdash-partial-job-1-3",
      "/backup/docs/sub/.fdash-partial-job-1-4",
    ]);
    expect(recorded.steps.map((step) => [step.ref, step.status, step.bytes])).toEqual([
      ["0:a.txt", "done", 4],
      ["0:sub/b.txt", "done", 2],
      ["0:", "done", 0],
    ]);
    const last = recorded.progress.at(-1);
    expect(last).toMatchObject({
      phase: "working",
      bytesDone: 6,
      bytesTotal: 6,
      itemsDone: 4,
      itemsTotal: 4,
    });
    expect(
      unwrap(await env.backup.list(p("/backup/docs")))
        .entries.map((entry) => entry.name)
        .sort(),
    ).toEqual(["a.txt", "sub"]);
  });

  it("moves across devices file by file, verifying before the source is deleted", async () => {
    const env = setup();
    const { outcome } = await run(env, [{ type: "move", from: p("/media/docs"), to: p("/backup/docs") }], {
      verifyChecksum: true,
    });
    expect(outcome.status).toBe("succeeded");
    expect(await text(env.backup, "/backup/docs/sub/b.txt")).toBe("bb");
    expect((await env.media.stat(p("/media/docs"))).ok).toBe(false);
  });

  it("moves on one device with a single rename", async () => {
    const env = setup({ backupDevice: "media" });
    const { outcome, recorded } = await run(env, [
      { type: "move", from: p("/media/docs"), to: p("/backup/moved") },
    ]);
    expect(outcome.status).toBe("succeeded");
    expect(recorded.steps.map((step) => step.ref)).toEqual(["0:"]);
    expect(await text(env.backup, "/backup/moved/sub/b.txt")).toBe("bb");
    expect((await env.media.stat(p("/media/docs"))).ok).toBe(false);
  });

  it("merges a moved folder into an existing one and keeps sources it skipped", async () => {
    const env = setup({ backupDevice: "media" });
    env.backup.seedFile("/docs/a.txt", "old");
    const { outcome } = await run(env, [{ type: "move", from: p("/media/docs"), to: p("/backup/docs") }], {
      policy: "skip",
    });
    expect(outcome).toMatchObject({ status: "succeeded", result: { itemsSkipped: 1 } });
    expect(await text(env.backup, "/backup/docs/a.txt")).toBe("old");
    expect(await text(env.backup, "/backup/docs/sub/b.txt")).toBe("bb");
    expect(await text(env.media, "/media/docs/a.txt")).toBe("aaaa");
    expect((await env.media.stat(p("/media/docs/sub"))).ok).toBe(false);
  });

  it("asks about conflicts and applies an answer to all the remaining ones", async () => {
    const env = setup();
    env.backup.seedFile("/docs/a.txt", "old-a").seedFile("/docs/sub/b.txt", "old-b");
    const { outcome, recorded } = await run(
      env,
      [{ type: "copy", from: p("/media/docs"), to: p("/backup/docs") }],
      {
        answers: [{ questionId: "q", resolution: "rename", applyToAll: true }],
      },
    );
    expect(outcome.status).toBe("succeeded");
    expect(recorded.questions).toHaveLength(1);
    expect(recorded.questions[0]).toMatchObject({
      source: p("/media/docs/a.txt"),
      sourceSize: 4,
      targetSize: 5,
    });
    expect(await text(env.backup, "/backup/docs/a (2).txt")).toBe("aaaa");
    expect(await text(env.backup, "/backup/docs/sub/b (2).txt")).toBe("bb");
    expect(await text(env.backup, "/backup/docs/a.txt")).toBe("old-a");
  });

  it("overwrites only older targets with overwriteIfNewer", async () => {
    const env = setup();
    env.backup.seedFile("/docs/a.txt", "newer", 900).seedFile("/docs/sub/b.txt", "older", 100);
    const { outcome } = await run(env, [{ type: "copy", from: p("/media/docs"), to: p("/backup/docs") }], {
      policy: "overwriteIfNewer",
    });
    expect(outcome).toMatchObject({ status: "succeeded", result: { itemsSkipped: 1 } });
    expect(await text(env.backup, "/backup/docs/a.txt")).toBe("newer");
    expect(await text(env.backup, "/backup/docs/sub/b.txt")).toBe("bb");
  });

  it("is cancelled while waiting for an answer, and between items", async () => {
    const env = setup();
    env.backup.seedFile("/docs/a.txt", "old");
    const asked = await run(env, [{ type: "copy", from: p("/media/docs"), to: p("/backup/docs") }], {
      answers: [undefined],
    });
    expect(asked.outcome.status).toBe("cancelled");
    const signal = { aborted: true };
    const stopped = await run(setup(), [{ type: "delete", path: p("/media/docs") }], { signal });
    expect(stopped.outcome.status).toBe("cancelled");
  });

  it("skips steps completed in an earlier attempt", async () => {
    const env = setup();
    const { outcome, recorded } = await run(
      env,
      [{ type: "copy", from: p("/media/docs"), to: p("/backup/docs") }],
      {
        recorded: [{ ref: stepRef(0, [name("a.txt")]), status: "done" }],
      },
    );
    expect(outcome.status).toBe("succeeded");
    expect(recorded.steps.map((step) => step.ref)).toEqual(["0:sub/b.txt", "0:"]);
    expect((await env.backup.stat(p("/backup/docs/a.txt"))).ok).toBe(false);
  });

  it("fails early when the target root has too little space", async () => {
    const env = setup({ capacity: 3 });
    const { outcome, recorded } = await run(env, [
      { type: "copy", from: p("/media/docs"), to: p("/backup/docs") },
    ]);
    expect(outcome).toMatchObject({ status: "failed", error: { code: "NO_SPACE" } });
    expect(recorded.steps).toEqual([]);
  });

  it("deletes a tree, creates folders, renames and writes small files", async () => {
    const env = setup();
    const { outcome } = await run(env, [
      { type: "delete", path: p("/media/docs") },
      { type: "mkdir", path: p("/media/new") },
      { type: "rename", path: p("/media/empty"), newName: name("renamed") },
      { type: "writeFile", path: p("/media/new/info.nfo"), content: new TextEncoder().encode("nfo") },
    ]);
    expect(outcome.status).toBe("succeeded");
    expect((await env.media.stat(p("/media/docs"))).ok).toBe(false);
    expect(unwrap(await env.media.stat(p("/media/renamed"))).kind).toBe("directory");
    expect(await text(env.media, "/media/new/info.nfo")).toBe("nfo");
  });

  it("recreates links inside the target's root and skips the others with a warning", async () => {
    const env = setup();
    unwrap(await env.media.symlink(p("/media/docs/link"), p("/media/docs/a.txt")));
    const within = await run(env, [{ type: "copy", from: p("/media/docs"), to: p("/media/copy") }]);
    expect(within.outcome.status).toBe("succeeded");
    expect(unwrap(await env.media.stat(p("/media/copy/link"))).kind).toBe("symlink");
    const across = await run(env, [{ type: "copy", from: p("/media/docs"), to: p("/backup/docs") }]);
    expect(across.outcome).toMatchObject({ status: "succeeded", result: { itemsSkipped: 1 } });
    expect(across.recorded.warnings).toHaveLength(1);
  });

  it("stops at the first failing step and records it", async () => {
    const env = setup();
    env.backup.seedFile("/docs", "a file where a folder should go");
    const { outcome, recorded } = await run(
      env,
      [{ type: "copy", from: p("/media/docs"), to: p("/backup/docs") }],
      {
        policy: "overwrite",
      },
    );
    expect(outcome).toMatchObject({ status: "failed", error: { code: "ALREADY_EXISTS" } });
    expect(recorded.steps).toEqual([]);
  });
});
