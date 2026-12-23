import { mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { testPath as p } from "@fdash-app/application/testing";
import type { Core } from "@fdash-app/core-api";
import { type JobId, OWNER_IDENTITY, unwrap } from "@fdash-app/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createIsolationCore, type IsolationCore, untilStatus } from "../test-support/isolation-core.ts";
import { createTempDir, type TempDir } from "../test-support/temp-dir.ts";

/**
 * Names a target root cannot store (G45) with a real worker process, real directories and the
 * real SQLite file: the share root is declared as following Windows name rules, so the worker's
 * scan finds `a?.txt` and `CON` and asks before writing anything. Not on Windows, where no root can
 * hold such a source.
 */
/** The job's next unanswered question, or the job once it ended. */
async function nextQuestionOrEnd(core: Core, id: JobId, answered: ReadonlySet<string>, timeoutMs = 15_000) {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const view = unwrap(await core.useCases.getJob.execute(OWNER_IDENTITY, id));
    if (view.job.status === "succeeded" || view.job.status === "failed") return view;
    const pending = view.question;
    if (view.job.status === "waitingInput" && pending !== undefined && !answered.has(pending.questionId)) {
      return view;
    }
    if (Date.now() > until) throw new Error(`Job is still ${view.job.status}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

describe.skipIf(process.platform === "win32")("names the target cannot store, in a real worker", () => {
  let dir: TempDir;
  let isolated: IsolationCore | undefined;

  beforeEach(() => {
    dir = createTempDir("invalid-names");
    mkdirSync(join(dir.path, "media", "docs"), { recursive: true });
    mkdirSync(join(dir.path, "share"));
    writeFileSync(join(dir.path, "media", "docs", "ok.txt"), "ok");
    writeFileSync(join(dir.path, "media", "docs", "a?.txt"), "question");
    writeFileSync(join(dir.path, "media", "docs", "CON"), "device");
  });

  afterEach(async () => {
    await isolated?.close();
    isolated = undefined;
    dir.remove();
  });

  async function copyDocs(core: Core): Promise<JobId> {
    const stored = unwrap(
      await core.useCases.preparePlan.execute(OWNER_IDENTITY, {
        kind: "copy",
        sources: [p("/media/docs")],
        targetDir: p("/share"),
        conflictPolicy: "ask",
      }),
    );
    return unwrap(await core.useCases.submitPlan.execute(OWNER_IDENTITY, stored.plan.id)).job.id;
  }

  it("asks before writing, then renames and skips as answered", async () => {
    isolated = await createIsolationCore(dir.path, { extraRoots: ["share"], windowsNamesRoots: ["share"] });
    const { core } = isolated;
    const id = await copyDocs(core);
    const first = await untilStatus(core, id, ["waitingInput", "failed", "succeeded"]);
    expect(first.question?.kind).toBe("invalidName");
    // Asked in the scan phase: nothing is in the target yet.
    // (The root's startup probe may still have its own folder there.)
    expect(readdirSync(join(dir.path, "share")).filter((name) => !name.startsWith(".fdash-probe-"))).toEqual(
      [],
    );
    const answered = new Set<string>();
    for (let view = first; view.job.status === "waitingInput"; ) {
      const question = view.question;
      if (question === undefined || question.kind !== "invalidName")
        throw new Error("Expected an invalidName question");
      answered.add(question.questionId);
      const resolution = question.source.name === "CON" ? "skip" : "rename";
      unwrap(
        await core.useCases.answerJob.execute(OWNER_IDENTITY, id, {
          questionId: question.questionId,
          resolution,
          applyToAll: false,
        }),
      );
      view = await nextQuestionOrEnd(core, id, answered);
      if (view.job.status !== "waitingInput") {
        expect(view.job.status).toBe("succeeded");
        break;
      }
    }
    expect(answered.size).toBe(2);
    expect(readdirSync(join(dir.path, "share", "docs")).sort()).toEqual(["a_.txt", "ok.txt"]);
  }, 30_000);

  it("refuses an answer that does not fit the question (overwrite)", async () => {
    isolated = await createIsolationCore(dir.path, { extraRoots: ["share"], windowsNamesRoots: ["share"] });
    const { core } = isolated;
    const id = await copyDocs(core);
    const view = await untilStatus(core, id, ["waitingInput"]);
    const answered = await core.useCases.answerJob.execute(OWNER_IDENTITY, id, {
      questionId: view.question?.questionId ?? "",
      resolution: "overwrite",
      applyToAll: false,
    });
    expect(!answered.ok && answered.error.code).toBe("VALIDATION_ERROR");
    unwrap(await core.useCases.cancelJob.execute(OWNER_IDENTITY, id));
    expect((await untilStatus(core, id, ["cancelled", "failed"])).job.status).toBe("cancelled");
    // (The root's startup probe may still have its own folder there.)
    expect(readdirSync(join(dir.path, "share")).filter((name) => !name.startsWith(".fdash-probe-"))).toEqual(
      [],
    );
  }, 30_000);
});
