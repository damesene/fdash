import type { CoreClient, CoreClientError } from "@fdash/web-core";
import { describe, expect, it } from "vitest";
import { prepareDroppedUpload } from "./drop-upload.ts";

const work = { rootId: "work", segments: ["dst"] };
const file = (name: string) => new File([name], name);

/**
 * A core whose folder plans succeed, or answer `planError` (such as a file where a folder goes);
 * the folder job runs `states` in order, then succeeds.
 */
function fakeCore(states: readonly string[] = [], planError: CoreClientError | null = null) {
  const calls: string[] = [];
  let look = 0;
  const client = {
    foldersPlan: async (body: { parent: { segments: string[] }; folders: string[][] }) => {
      calls.push(
        `folders in ${body.parent.segments.join("/")}: ${body.folders.map((f) => f.join("/")).join(", ")}`,
      );
      return planError === null ? { ok: true, value: { id: "p1" } } : { ok: false, error: planError };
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
  it("creates the dropped folder tree in one job, waits for it, and groups files per folder", async () => {
    const { client, calls } = fakeCore(["running", "succeeded"]);
    const result = await prepareDroppedUpload(
      client,
      work,
      {
        files: [
          { folders: [], file: file("top.txt") },
          { folders: ["photos", "2026"], file: file("b.jpg") },
          { folders: ["photos"], file: file("a.jpg") },
        ],
        folders: [["photos"], ["photos", "2026"]],
      },
      noPause,
    );
    expect(calls).toEqual(["folders in dst: photos, photos/2026", "job j-p1 running", "job j-p1 succeeded"]);
    expect(
      result.ok && result.value.map((group) => [group.dir.segments, group.files.map((f) => f.name)]),
    ).toEqual([
      [["dst"], ["top.txt"]],
      [["dst", "photos", "2026"], ["b.jpg"]],
      [["dst", "photos"], ["a.jpg"]],
    ]);
  });

  it("creates empty dropped folders, and no job at all for files dropped alone", async () => {
    const empty = fakeCore();
    const created = await prepareDroppedUpload(
      empty.client,
      work,
      { files: [], folders: [["empty"], ["full"], ["full", "inner"]] },
      noPause,
    );
    expect(created).toEqual({ ok: true, value: [] });
    expect(empty.calls[0]).toBe("folders in dst: empty, full, full/inner");

    const alone = fakeCore();
    await prepareDroppedUpload(alone.client, work, {
      files: [{ folders: [], file: file("a") }],
      folders: [],
    });
    expect(alone.calls).toEqual([]);
  });

  it("stops when the folders cannot be created or a file has a folder's name, uploading nothing", async () => {
    const full = fakeCore(["failed"]);
    const failed = await prepareDroppedUpload(
      full.client,
      work,
      { files: [{ folders: ["x", "y"], file: file("a") }], folders: [] },
      noPause,
    );
    expect(failed).toEqual({ ok: false, error: { kind: "api", code: "NO_SPACE", message: "full" } });

    const conflict = { kind: "api", code: "ALREADY_EXISTS", message: "not a folder" } as const;
    const onFile = fakeCore([], conflict);
    const refused = await prepareDroppedUpload(
      onFile.client,
      work,
      { files: [{ folders: ["notes.txt"], file: file("a") }], folders: [["notes.txt"]] },
      noPause,
    );
    expect(refused).toEqual({ ok: false, error: conflict });
    expect(onFile.calls).toEqual(["folders in dst: notes.txt"]);
  });
});
