import type { CoreClient } from "@fdash/web-core";
import { describe, expect, it } from "vitest";
import { prepareDroppedUpload } from "./drop-upload.ts";

const work = { rootId: "work", segments: ["dst"] };
const file = (name: string) => new File([name], name);

/** A core where `existing` folders exist; new-folder jobs run `states` in order (then succeed). */
function fakeCore(existing: readonly string[], states: readonly string[] = []) {
  const calls: string[] = [];
  const created = new Set(existing);
  let look = 0;
  let plans = 0;
  const client = {
    stat: async (text: string) => {
      calls.push(`stat ${text}`);
      return created.has(text)
        ? { ok: true, value: {} }
        : { ok: false, error: { kind: "api", code: "NOT_FOUND", message: "none" } };
    },
    mkdirPlan: async (body: { parent: { segments: string[] }; name: string }) => {
      plans += 1;
      calls.push(`mkdir ${[...body.parent.segments, body.name].join("/")}`);
      created.add(`/work/${[...body.parent.segments, body.name].join("/")}`);
      return { ok: true, value: { id: `p${plans}` } };
    },
    submitJob: async ({ planId }: { planId: string }) => ({ ok: true, value: { id: `j-${planId}` } }),
    discardPlan: async () => ({ ok: true, value: null }),
    getJob: async (id: string) => {
      const status = states[look] ?? "succeeded";
      look += 1;
      calls.push(`job ${id} ${status}`);
      return {
        ok: true,
        value: {
          id,
          status,
          ...(status === "failed" ? { error: { code: "NO_SPACE", message: "full" } } : {}),
        },
      };
    },
  } as unknown as CoreClient;
  return { client, calls };
}

const noPause = async () => undefined;

describe("prepareDroppedUpload", () => {
  it("creates the dropped folders parents first, waits for each, and groups files per folder", async () => {
    const { client, calls } = fakeCore([], ["running", "succeeded"]);
    const result = await prepareDroppedUpload(
      client,
      work,
      [
        { folders: [], file: file("top.txt") },
        { folders: ["photos", "2026"], file: file("b.jpg") },
        { folders: ["photos"], file: file("a.jpg") },
      ],
      noPause,
    );
    expect(calls).toEqual([
      "stat /work/dst/photos",
      "mkdir dst/photos",
      "job j-p1 running",
      "job j-p1 succeeded",
      "stat /work/dst/photos/2026",
      "mkdir dst/photos/2026",
      "job j-p2 succeeded",
    ]);
    expect(
      result.ok && result.value.map((group) => [group.dir.segments, group.files.map((f) => f.name)]),
    ).toEqual([
      [["dst"], ["top.txt"]],
      [["dst", "photos", "2026"], ["b.jpg"]],
      [["dst", "photos"], ["a.jpg"]],
    ]);
  });

  it("uses a folder that exists already, and stops when a folder cannot be created", async () => {
    const existing = fakeCore(["/work/dst/photos"]);
    const merged = await prepareDroppedUpload(
      existing.client,
      work,
      [{ folders: ["photos"], file: file("a") }],
      noPause,
    );
    expect(merged.ok).toBe(true);
    expect(existing.calls).toEqual(["stat /work/dst/photos"]);

    const full = fakeCore([], ["failed"]);
    const failed = await prepareDroppedUpload(
      full.client,
      work,
      [{ folders: ["x", "y"], file: file("a") }],
      noPause,
    );
    expect(failed).toEqual({ ok: false, error: { kind: "api", code: "NO_SPACE", message: "full" } });
    expect(full.calls.filter((call) => call.startsWith("mkdir"))).toEqual(["mkdir dst/x"]);
  });
});
