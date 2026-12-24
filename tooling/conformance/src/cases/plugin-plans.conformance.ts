import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { useTestedCore } from "../harness/core.ts";
import { at, propose, submitOperations } from "../harness/operations.ts";
import { runCommand } from "../harness/plugins.ts";
import { change, refusal, stopped, succeeded } from "../harness/requests.ts";

/** A plugin asks in a form and proposes a plan with the answer; the job is the core's own (brief 8.6). */
describe("a plan a plugin proposes", () => {
  const core = useTestedCore({ plugins: true });
  const answerForm = (id: string, values: unknown) =>
    change(core(), "POST", `/plugins/plans/forms/${id}`, { values });

  it("runs all its operations in one job, in their order", async () => {
    await writeFile(join(core().media, "a.txt"), "content");
    const operations = [
      { type: "mkdir", path: at("media", "new") },
      { type: "copy", from: at("media", "a.txt"), to: at("media", "new", "b.txt") },
      { type: "writeFile", path: at("media", "new", "note.txt"), text: "written" },
      { type: "delete", path: at("media", "a.txt") },
    ] as const;
    const plan = await propose(core(), operations, "ask");
    expect(plan).toMatchObject({ origin: { kind: "plugin", pluginId: "plans" }, requiresConfirmation: true });
    expect(plan.operations.map(({ type }) => type)).toEqual(operations.map(({ type }) => type));
    // Nothing happens before the user confirms it.
    expect(await readdir(core().media)).toEqual(["a.txt"]);
    succeeded(await stopped(core(), (await submitOperations(core(), operations)).id));
    expect(await readdir(core().media)).toEqual(["new"]);
    expect((await readdir(join(core().media, "new"))).sort()).toEqual(["b.txt", "note.txt"]);
    expect(await readFile(join(core().media, "new", "b.txt"), "utf8")).toBe("content");
    expect(await readFile(join(core().media, "new", "note.txt"), "utf8")).toBe("written");
  });

  it("needs an answer that fits the form, which stays open until then", async () => {
    const { form } = await runCommand(core(), "form", "plans.propose");
    const error = await refusal(await answerForm(form.id, {}), 400, "VALIDATION_ERROR");
    expect(error.details).toHaveProperty("problems");
    const plan = JSON.stringify({ title: "Empty", operations: [], conflictPolicy: "ask" });
    expect((await answerForm(form.id, { plan })).status).not.toBe(404);
  });

  it("is not made once the form is closed", async () => {
    const { form } = await runCommand(core(), "form", "plans.propose");
    // Closing it again is fine.
    for (const _ of [1, 2])
      expect((await change(core(), "DELETE", `/plugins/plans/forms/${form.id}`)).status).toBe(204);
    await refusal(await answerForm(form.id, { plan: "{}" }), 404, "NOT_FOUND");
  });
});
