import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  ClearFinishedJobsResponseSchema,
  IDEMPOTENCY_KEY_HEADER,
  JobSchema,
  PlanSchema,
  routes,
} from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { useTestedCore } from "../harness/core.ts";
import { answer, change, getJob, inMedia, jobIn, makePlan, refusal, submit } from "../harness/requests.ts";

describe("plans", () => {
  const core = useTestedCore();
  const newFolder = (name: string) => makePlan(core(), "mkdir", { parent: inMedia(), name });

  it("wait to be submitted, and change nothing until then", async () => {
    const plan = await newFolder("later");
    expect(plan.operations).toEqual([{ type: "mkdir", path: inMedia("later") }]);
    expect(plan.expiresAt).toBeDefined();
    const read = PlanSchema.parse(await (await core().request(`/plans/${plan.id}`)).json());
    expect(read.operations).toEqual(plan.operations);
    expect(await readdir(core().media)).toEqual([]);
  });

  it("are gone once they were discarded", async () => {
    const { id } = await newFolder("never");
    const discarded = await change(core(), "DELETE", `/plans/${id}`);
    expect([discarded.status, await discarded.text()]).toEqual([204, ""]);
    expect((await core().request(`/plans/${id}`)).ok).toBe(false);
    expect((await change(core(), "POST", "/jobs", { planId: id })).ok).toBe(false);
  });

  it("are refused for names no file can have", async () => {
    for (const name of ["..", "a/b", ""]) {
      const response = await change(core(), "POST", "/plans/mkdir", { parent: inMedia(), name });
      expect(response.status, name).toBe(400);
    }
  });

  it("make a tree of folders, once for each key, and none where a file is", async () => {
    const parent = inMedia("out");
    const headers = { [IDEMPOTENCY_KEY_HEADER]: "folders-0001" };
    await mkdir(join(core().media, "out"));
    await writeFile(join(core().media, "out", "a.txt"), "");
    const tree = (folders: string[][]) =>
      change(core(), "POST", "/plans/folders", { parent, folders }, headers);
    const first = PlanSchema.parse(await (await tree([["x", "y"], ["z"]])).json());
    expect(first.operations).toEqual(
      [["x"], ["z"], ["x", "y"]].map((path) => ({ type: "mkdir", path: inMedia("out", ...path) })),
    );
    const again = PlanSchema.parse(await (await tree([["x", "y"], ["z"]])).json());
    expect(again.id).toBe(first.id);
    const other = (folders: string[][]) => change(core(), "POST", "/plans/folders", { parent, folders });
    await refusal(await other([["a.txt"]]), 409, "ALREADY_EXISTS");
    await refusal(await other([[]]), 400, "VALIDATION_ERROR");
  });
});

describe("jobs", () => {
  const core = useTestedCore();
  const file = (...path: string[]) => join(core().media, ...path);
  const folder = async (name: string, files: Readonly<Record<string, string>> = {}) => {
    await mkdir(file(name));
    for (const [child, content] of Object.entries(files)) await writeFile(file(name, child), content);
  };
  const run = async (kind: string, body: unknown) => {
    const plan = await makePlan(core(), kind, body);
    const { id } = await submit(core(), plan.id);
    return jobIn(core(), id, "succeeded", "failed");
  };
  const transfer = (kind: "copy" | "move", from: string, to: string, conflictPolicy = "ask") => ({
    kind,
    sources: [inMedia(from, "a.txt")],
    targetDir: inMedia(to),
    conflictPolicy,
  });

  it("create, copy, move, rename and delete", async () => {
    await folder("from", { "a.txt": "content" });
    expect(await run("mkdir", { parent: inMedia(), name: "to" })).toMatchObject({ status: "succeeded" });
    expect(await run("transfer", transfer("copy", "from", "to"))).toMatchObject({
      status: "succeeded",
      progress: { bytesDone: 7 },
    });
    expect(await readFile(file("to", "a.txt"), "utf8")).toBe("content");
    await run("rename", { path: inMedia("to", "a.txt"), newName: "b.txt" });
    await run("transfer", transfer("move", "from", "to"));
    expect((await readdir(file("to"))).sort()).toEqual(["a.txt", "b.txt"]);
    expect(await readdir(file("from"))).toEqual([]);
    await run("delete", { paths: [inMedia("to"), inMedia("from")] });
    expect(await readdir(core().media)).toEqual([]);
  });

  it("run a plan once, however often it is submitted", async () => {
    const plan = await makePlan(core(), "mkdir", { parent: inMedia(), name: "once" });
    const key = { [IDEMPOTENCY_KEY_HEADER]: "submit-once-1" };
    const send = async () =>
      JobSchema.parse(await (await change(core(), "POST", "/jobs", { planId: plan.id }, key)).json());
    const [first, second] = [await send(), await send()];
    expect(second.id).toBe(first.id);
    await jobIn(core(), first.id, "succeeded");
  });

  it("refuse a plan that was started with other choices", async () => {
    await folder("chosen", { "a.txt": "a", "b.txt": "b" });
    const paths = [inMedia("chosen", "a.txt"), inMedia("chosen", "b.txt")];
    const plan = await makePlan(core(), "delete", { paths });
    const { id } = await submit(core(), plan.id, [1]);
    const again = (excludedOperations: readonly number[]) =>
      change(core(), "POST", "/jobs", { planId: plan.id, excludedOperations });
    const { details } = await refusal(await again([]), 409, "CONFLICT");
    expect(details).toEqual({ reason: "startedOtherwise" });
    expect((await submit(core(), plan.id, [1])).id).toBe(id);
    await jobIn(core(), id, "succeeded");
    await refusal(await again([0]), 409, "CONFLICT");
    expect(await readdir(file("chosen"))).toEqual(["b.txt"]);
  });

  it("ask about a file that exists and go on with the answer", async () => {
    await folder("new", { "a.txt": "new" });
    await folder("old", { "a.txt": "old" });
    const plan = await makePlan(core(), "transfer", transfer("copy", "new", "old"));
    const { id } = await submit(core(), plan.id);
    const { question } = await jobIn(core(), id, "waitingInput");
    if (question?.kind !== "conflict") throw new Error("The job does not ask about the conflict");
    const answer = { questionId: question.questionId, resolution: "overwrite", applyToAll: false };
    const wrong = await change(core(), "POST", `/jobs/${id}/answer`, { ...answer, questionId: "other" });
    expect(wrong.ok).toBe(false);
    expect((await change(core(), "POST", `/jobs/${id}/answer`, answer)).status).toBe(200);
    await jobIn(core(), id, "succeeded");
    expect(await readFile(file("old", "a.txt"), "utf8")).toBe("new");
  });

  it("are cancelled while they ask", async () => {
    await folder("left", { "a.txt": "left" });
    await folder("right", { "a.txt": "right" });
    const plan = await makePlan(core(), "transfer", transfer("copy", "left", "right"));
    const { id } = await submit(core(), plan.id);
    await jobIn(core(), id, "waitingInput");
    expect((await change(core(), "POST", `/jobs/${id}/cancel`)).status).toBe(200);
    await jobIn(core(), id, "cancelled");
    expect(await readFile(file("right", "a.txt"), "utf8")).toBe("right");
  });

  it("start from a clipboard draft", async () => {
    await folder("clip", { "a.txt": "clip" });
    await folder("pasted");
    const sources = { kind: "copy", sources: [inMedia("clip", "a.txt")] };
    const created = await change(core(), "POST", "/jobs/drafts", sources);
    const draft = JobSchema.parse(await created.json());
    expect(draft.status).toBe("draft");
    const target = { targetDir: inMedia("pasted"), conflictPolicy: "ask" };
    expect((await change(core(), "POST", `/jobs/drafts/${draft.id}/paste`, target)).status).toBe(200);
    await jobIn(core(), draft.id, "succeeded");
    expect(await readdir(file("pasted"))).toEqual(["a.txt"]);
  });

  it("start once from a draft that took more files, as a paste or by themselves", async () => {
    await folder("drafts", { "a.txt": "a", "b.txt": "b" });
    const post = (path: string, body: unknown, headers = {}) =>
      change(core(), "POST", `/jobs/drafts${path}`, body, headers);
    for (const action of ["paste", "start"]) {
      await folder(action);
      const created = await post("", { kind: "copy", sources: [inMedia("drafts", "a.txt")] });
      const { id } = JobSchema.parse(await created.json());
      const more = { sources: [inMedia("drafts", "b.txt"), inMedia("drafts", "a.txt")] };
      const added = JobSchema.parse(await (await post(`/${id}/add`, more)).json());
      expect(added.draft).toMatchObject({ sources: { length: 2 } });
      const target = { targetDir: inMedia(action), conflictPolicy: "ask" };
      const send = () => post(`/${id}/${action}`, target, { [IDEMPOTENCY_KEY_HEADER]: `${action}-0001` });
      const first = JobSchema.parse(await (await send()).json());
      expect(first).toMatchObject({ id, plan: { conflictPolicy: "ask", operations: { length: 2 } } });
      expect(JobSchema.parse(await (await send()).json())).toEqual(first);
      await refusal(await post(`/${id}/${action}`, target), 409, "INVALID_TRANSITION");
      await jobIn(core(), id, "succeeded");
      expect((await readdir(file(action))).sort()).toEqual(["a.txt", "b.txt"]);
      await refusal(await post(`/unknown/${action}`, target), 404, "NOT_FOUND");
    }
  });

  it("that failed run again as another job, once", async () => {
    await folder("lost", { "a.txt": "back" });
    await folder("found", { "a.txt": "old" });
    const plan = await makePlan(core(), "transfer", transfer("copy", "lost", "found"));
    const { id } = await submit(core(), plan.id);
    // What it copies goes away while it asks.
    const asking = await jobIn(core(), id, "waitingInput");
    await rename(file("lost", "a.txt"), file("lost", "b.txt"));
    expect((await answer(core(), asking, "overwrite")).status).toBe(200);
    await jobIn(core(), id, "failed");
    await rename(file("lost", "b.txt"), file("lost", "a.txt"));
    const again = async (headers = {}) =>
      JobSchema.parse(await (await change(core(), "POST", `/jobs/${id}/retry`, undefined, headers)).json());
    const key = { [IDEMPOTENCY_KEY_HEADER]: "retry-0001" };
    const first = await again(key);
    expect(first.id).not.toBe(id);
    expect(await again(key)).toEqual(first);
    await answer(core(), await jobIn(core(), first.id, "waitingInput"), "overwrite");
    await jobIn(core(), first.id, "succeeded");
    // A repeat without a key gets the same retry.
    expect((await again()).id).toBe(first.id);
    expect(await getJob(core(), id)).toMatchObject({ status: "failed", retriedAs: first.id });
    expect(await readFile(file("found", "a.txt"), "utf8")).toBe("back");
  });

  it("are listed by status and leave the list when they are discarded or cleared", async () => {
    const plan = await makePlan(core(), "mkdir", { parent: inMedia(), name: "listed" });
    const { id } = await submit(core(), plan.id);
    await jobIn(core(), id, "succeeded");
    const ids = async (status: string) => {
      const response = await core().request(`/jobs?status=${status}`);
      const { jobs } = routes.listJobs.response.parse(await response.json());
      return jobs.map((job) => job.id);
    };
    expect(await ids("succeeded")).toContain(id);
    expect(await ids("running,queued")).toEqual([]);
    expect((await change(core(), "DELETE", `/jobs/${id}`)).status).toBe(204);
    await refusal(await core().request(`/jobs/${id}`), 404, "NOT_FOUND");
    const rest = await change(core(), "POST", "/jobs/clear-finished");
    expect(ClearFinishedJobsResponseSchema.parse(await rest.json()).removed).toBeGreaterThan(0);
    expect(await ids("succeeded,cancelled")).toEqual([]);
  });

  it("refuse what their status does not allow", async () => {
    const { id } = await run("mkdir", { parent: inMedia(), name: "done" });
    for (const action of ["cancel", "resume", "retry"]) {
      expect((await change(core(), "POST", `/jobs/${id}/${action}`)).status, action).toBe(409);
    }
    expect((await getJob(core(), id)).status).toBe("succeeded");
    await refusal(await change(core(), "POST", "/jobs/unknown/cancel"), 404, "NOT_FOUND");
  });
});
