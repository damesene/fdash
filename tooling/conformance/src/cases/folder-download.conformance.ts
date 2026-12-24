import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { JobSchema, ListPluginsResponseSchema } from "@fdash-app/contracts";
import { beforeAll, describe, expect, it } from "vitest";
import { useTestedCore } from "../harness/core.ts";
import { change, inMedia, jobIn, refusal } from "../harness/requests.ts";

describe("a download of folders", { timeout: 60_000 }, () => {
  const core = useTestedCore({ plugins: true });
  const ask = (...sources: string[][]) =>
    change(core(), "POST", "/jobs/download", {
      sources: sources.map((path) => inMedia(...path)),
      pluginId: "concat",
      operationId: "concat",
    });
  const fetchFile = (id: string) => core().request(`/jobs/${id}/download`);

  async function jobFor(...sources: string[][]): Promise<string> {
    const response = await ask(...sources);
    expect(response.status).toBe(200);
    return JobSchema.parse(await response.json()).id;
  }

  beforeAll(async () => {
    const write = async (path: string, content: string | Uint8Array) => {
      await mkdir(join(core().media, path, ".."), { recursive: true });
      await writeFile(join(core().media, path), content);
    };
    await write("photos/a.txt", "AAA");
    await write("photos/trip/b.txt", "BB");
    await write("photos/z.txt", "Z");
    await write("broken/__fail", "");
    // More than the connection and the processes on the way hold.
    await write("large/data.bin", new Uint8Array(64 * 1024 * 1024));
  });

  it("is offered by the plugin that packs them", async () => {
    const response = await core().request("/plugins");
    const { plugins } = ListPluginsResponseSchema.parse(await response.json());
    expect(plugins.find((plugin) => plugin.id === "concat")?.downloads).toMatchObject([
      { label: "Concatenated", extension: ".cat" },
    ]);
  });

  it("sends the plugin's file of a folder, once", async () => {
    const id = await jobFor(["photos"]);
    const file = await fetchFile(id);
    expect([file.status, await file.text()]).toEqual([200, "AAABBZ"]);
    expect(Object.fromEntries(file.headers)).toMatchObject({
      "content-type": "application/x-concat",
      "content-disposition": expect.stringMatching(/^attachment;.*photos\.cat/) as string,
      "cache-control": "no-store",
    });
    const done = await jobIn(core(), id, "succeeded", "failed");
    expect(done.status).toBe("succeeded");
    expect(done.label).toMatchObject({ kind: "download", fileName: "photos.cat" });
    expect((await fetchFile(id)).ok).toBe(false);
  });

  it("names the file of several items after their folder", async () => {
    const file = await fetchFile(await jobFor(["photos", "a.txt"], ["photos", "z.txt"]));
    expect(await file.text()).toBe("AAAZ");
    expect(file.headers.get("content-disposition")).toContain("photos.cat");
  });

  it("is refused for what does not exist", async () => {
    await refusal(await ask(["missing"]), 404, "NOT_FOUND");
    await refusal(await fetchFile("missing"), 404, "NOT_FOUND");
  });

  it("fails with its plugin", async () => {
    const id = await jobFor(["broken"]);
    expect((await fetchFile(id)).ok).toBe(false);
    expect((await jobIn(core(), id, "succeeded", "failed")).status).toBe("failed");
  });

  it("is cancelled when the reader goes away", async () => {
    const id = await jobFor(["large"]);
    const leaving = new AbortController();
    const response = await core().request(`/jobs/${id}/download`, { signal: leaving.signal });
    await response.body?.getReader().read();
    leaving.abort();
    expect((await jobIn(core(), id, "cancelled", "succeeded", "failed")).status).toBe("cancelled");
  });
});
