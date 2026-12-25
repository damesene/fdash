import type { CoreClient } from "@fdash-app/web-core";
import { describe, expect, it } from "vitest";
import { executeFileAction } from "./file-actions.ts";

const plan = {
  id: "p1",
  title: "t",
  operations: [],
  conflictPolicy: "ask",
  requiresConfirmation: false,
  expiresAt: 9,
};
const job = { id: "p1", label: "t" };

function fakeCore(submit: "ok" | "fail") {
  const calls: string[] = [];
  const client = {
    transferPlan: async ({ body }: { body: unknown }) => {
      calls.push(`transfer ${JSON.stringify(body)}`);
      return { ok: true, value: plan };
    },
    mkdirPlan: async ({ body }: { body: unknown }) => {
      calls.push(`mkdir ${JSON.stringify(body)}`);
      return { ok: true, value: plan };
    },
    renamePlan: async ({ body }: { body: unknown }) => {
      calls.push(`rename ${JSON.stringify(body)}`);
      return { ok: true, value: plan };
    },
    deletePlan: async ({ body }: { body: unknown }) => {
      calls.push(`delete ${JSON.stringify(body)}`);
      return { ok: true, value: plan };
    },
    submitJob: async ({ body: { planId } }: { body: { planId: string } }) => {
      calls.push(`submit ${planId}`);
      return submit === "ok"
        ? { ok: true, value: job }
        : { ok: false, error: { kind: "api", code: "PLAN_EXPIRED", message: "expired" } };
    },
    discardPlan: async ({ params: { id } }: { params: { id: string } }) => {
      calls.push(`discard ${id}`);
      return { ok: true, value: null };
    },
  } as unknown as CoreClient;
  return { client, calls };
}

const docs = { rootId: "media", segments: ["docs"] };
const a = { path: { rootId: "media", segments: ["docs", "a"] }, displayName: "a", kind: "file" as const };

describe("file actions", () => {
  it("discards the plan and submits nothing when the user gave up while it was prepared (R-W1)", async () => {
    const { client, calls } = fakeCore("ok");
    const controller = new AbortController();
    const mkdirPlan = client.mkdirPlan.bind(client);
    const result = await executeFileAction(
      {
        ...client,
        mkdirPlan: async (...args) => {
          const plan = await mkdirPlan(...args);
          controller.abort();
          return plan;
        },
      },
      { kind: "mkdir", parent: docs },
      { name: "New" },
      { signal: controller.signal },
    );
    expect(result.ok).toBe(false);
    expect(calls).toEqual([
      'mkdir {"parent":{"rootId":"media","segments":["docs"]},"name":"New"}',
      "discard p1",
    ]);
  });

  it("prepares the plan the dialog describes, then submits it", async () => {
    const { client, calls } = fakeCore("ok");
    await executeFileAction(
      client,
      { kind: "transfer", mode: "move", items: [a], targetDir: docs },
      { conflictPolicy: "skip" },
    );
    await executeFileAction(client, { kind: "mkdir", parent: docs }, { name: "New" });
    await executeFileAction(client, { kind: "rename", item: a }, { name: "b" });
    // A name that is not UTF-8 travels as its bytes (ADR-0004).
    await executeFileAction(client, { kind: "rename", item: a }, { name: { bytes: "YmFk/y5sb2c=" } });
    // A target the user typed replaces the other panel's folder.
    await executeFileAction(
      client,
      { kind: "transfer", mode: "copy", items: [a], targetDir: docs },
      { conflictPolicy: "ask", targetDir: { rootId: "media", segments: ["out"] } },
    );
    expect(await executeFileAction(client, { kind: "delete", items: [a] }, {})).toEqual({
      ok: true,
      value: job,
    });
    expect(calls).toEqual([
      `transfer ${JSON.stringify({ kind: "move", sources: [a.path], targetDir: docs, conflictPolicy: "skip" })}`,
      "submit p1",
      `mkdir ${JSON.stringify({ parent: docs, name: "New" })}`,
      "submit p1",
      `rename ${JSON.stringify({ path: a.path, newName: "b" })}`,
      "submit p1",
      `rename ${JSON.stringify({ path: a.path, newName: { bytes: "YmFk/y5sb2c=" } })}`,
      "submit p1",
      `transfer ${JSON.stringify({
        kind: "copy",
        sources: [a.path],
        targetDir: { rootId: "media", segments: ["out"] },
        conflictPolicy: "ask",
      })}`,
      "submit p1",
      `delete ${JSON.stringify({ paths: [a.path] })}`,
      "submit p1",
    ]);
  });

  it("discards a plan whose submission fails", async () => {
    const { client, calls } = fakeCore("fail");
    const result = await executeFileAction(client, { kind: "delete", items: [a] }, {});
    expect(result).toMatchObject({ ok: false, error: { code: "PLAN_EXPIRED" } });
    expect(calls.at(-1)).toBe("discard p1");
  });
});
