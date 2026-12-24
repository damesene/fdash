import { mkdir, readdir, readFile } from "node:fs/promises";
import { request } from "node:http";
import { join } from "node:path";
import {
  API_PREFIX,
  CreateUploadResponseSchema,
  EntrySchema,
  encodeQuery,
  IDEMPOTENCY_KEY_HEADER,
} from "@fdash-app/contracts";
import { beforeAll, describe, expect, it } from "vitest";
import { useTestedCore } from "../harness/core.ts";
import { CSRF, change, inMedia, jobIn, rawRequest, refusal } from "../harness/requests.ts";

const BINARY = { ...CSRF, "content-type": "application/octet-stream" };
const LIMIT = 1024 * 1024;

/** Whatever a client sends, nothing of what was refused is left, not even a temporary file. */
describe("a hostile upload", () => {
  const core = useTestedCore({
    settings: { uploads: { maxFileMegabytes: 1 } },
    roots: [{ id: "media" }, { id: "kept", readOnly: true }],
  });
  const folder = () => join(core().media, "in");
  const nothingWritten = async () => {
    expect(await readdir(core().media, { recursive: true })).toEqual(["in"]);
    expect(await readdir(core().root("kept"))).toEqual([]);
  };
  const target = (name: string, dir = "/media/in") => `/fs/upload${encodeQuery({ dir, name })}`;
  /** Without a length, so the core learns only at the end how much it is. */
  const streamed = (path: string, bytes: number) =>
    core().request(path, {
      method: "PUT",
      headers: BINARY,
      body: new Blob([new Uint8Array(bytes)]).stream(),
      duplex: "half",
    });

  beforeAll(async () => {
    await mkdir(folder());
  });

  it("of one file is refused by its announced length, before its bytes", async () => {
    const headers = { ...BINARY, "content-length": LIMIT + 1 };
    const refused = await rawRequest(core(), "PUT", `${API_PREFIX}${target("big.bin")}`, headers);
    expect([refused.status, JSON.parse(refused.body)]).toMatchObject([
      400,
      { error: { code: "VALIDATION_ERROR", details: { reason: "tooLarge", maxBytes: LIMIT } } },
    ]);
    await nothingWritten();
  });

  it("of one file without a length is cut off at the limit", async () => {
    const error = await refusal(await streamed(target("big.bin"), LIMIT + 1), 400, "VALIDATION_ERROR");
    expect(error.details).toMatchObject({ reason: "tooLarge", maxBytes: LIMIT });
    await nothingWritten();
  });

  it("never leaves its folder", async () => {
    const put = (path: string) => core().request(path, { method: "PUT", headers: BINARY, body: "x" });
    const refused = [
      ...["..", ".", "", "../x", "a/b", "..%2Fx", "%2e%2e", "a\u0000b"].map((name) => target(name)),
      ...["/media/in/..", "/media/../..", "/media/in/%2e%2e", "/elsewhere/in"].map((dir) =>
        target("x.txt", dir),
      ),
    ];
    for (const path of refused) {
      const { status } = await put(path);
      expect([path, status >= 400 && status < 500]).toEqual([path, true]);
    }
    await nothingWritten();
  });

  describe("as a job", () => {
    const create = (path: string[], size: number, targetDir: unknown = inMedia("in")) =>
      change(core(), "POST", "/jobs/upload", {
        targetDir,
        files: [{ path, size }],
        folders: [],
        conflictPolicy: "ask",
      });

    it("does not start with a file too large, a name that is none or a root it may not change", async () => {
      const tooLarge = await refusal(await create(["f"], LIMIT + 1), 400, "VALIDATION_ERROR");
      expect(tooLarge.details).toMatchObject({ reason: "tooLarge", maxBytes: LIMIT });
      for (const name of ["..", ".", "a/b"]) expect((await create([name], 1)).status).toBe(400);
      const kept = await create(["f"], 1, { rootId: "kept", segments: [] });
      await refusal(kept, 403, "ROOT_READ_ONLY");
      await nothingWritten();
    });

    it.each([11, 9])("fails when %i bytes come for the 10 announced", async (bytes) => {
      const answer = CreateUploadResponseSchema.parse(await (await create(["f"], 10)).json());
      if (answer.outcome !== "started") throw new Error("The upload did not start");
      const sent = await streamed(`/jobs/${answer.job.id}/files/0`, bytes);
      const error = await refusal(sent, 400, "VALIDATION_ERROR");
      expect(error.details).toMatchObject({ reason: "sizeMismatch", expectedBytes: 10 });
      await jobIn(core(), answer.job.id, "failed");
      await nothingWritten();
    });
  });
});

describe("an upload repeated with the same key", () => {
  const core = useTestedCore({ settings: { uploads: { maxFileMegabytes: 1 } } });
  const path = `/fs/upload${encodeQuery({ dir: "/media", name: "x.txt" })}`;
  const headers = (key: string) => ({ ...BINARY, [IDEMPOTENCY_KEY_HEADER]: key });
  const put = (key: string, body: string) =>
    core().request(path, { method: "PUT", headers: headers(key), body });

  it("writes after one that failed or was cut off, and never after one that succeeded", async () => {
    const key = "upload-0001";
    expect((await put(key, "x".repeat(LIMIT + 1))).status).toBe(400);
    const browser = request(`${core().origin}${API_PREFIX}${path}`, {
      method: "PUT",
      headers: { ...headers(key), "content-length": 12 },
      agent: false,
    });
    browser.on("error", () => undefined);
    browser.write("half ");
    const files = () => readdir(core().media);
    // Its temporary file.
    await expect.poll(files).toHaveLength(1);
    // Waits for the first one, and writes its own bytes when that is gone.
    const waiting = put(key, "mine");
    browser.destroy();
    const written = await waiting;
    expect(written.status).toBe(200);
    const entry = EntrySchema.parse(await written.json());
    expect(entry).toMatchObject({ displayName: "x.txt", size: 4 });
    const again = await put(key, "other");
    expect([again.status, EntrySchema.parse(await again.json())]).toEqual([200, entry]);
    expect(await readFile(join(core().media, "x.txt"), "utf8")).toBe("mine");
    expect(await files()).toEqual(["x.txt"]);
  });
});
