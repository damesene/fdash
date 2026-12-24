import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { join } from "node:path";
import {
  API_PREFIX,
  CreateUploadResponseSchema,
  EntrySchema,
  encodeQuery,
  UploadFileResponseSchema,
} from "@fdash-app/contracts";
import { beforeAll, describe, expect, it } from "vitest";
import { useTestedCore } from "../harness/core.ts";
import { CSRF, change, getJob, inMedia, jobIn, refusal } from "../harness/requests.ts";

const BINARY = { ...CSRF, "content-type": "application/octet-stream" };

describe("uploads", () => {
  const core = useTestedCore();
  const read = (...path: string[]) => readFile(join(core().media, ...path), "utf8");

  beforeAll(async () => {
    for (const folder of ["one", "job", "cut"]) await mkdir(join(core().media, folder));
  });

  describe("of one file", () => {
    const upload = (name: string, body: string, conflict?: string) => {
      const query = encodeQuery({ dir: "/media/one", name, conflict });
      return core().request(`/fs/upload${query}`, { method: "PUT", headers: BINARY, body });
    };

    it("writes the bytes and answers the entry", async () => {
      const response = await upload("new.txt", "hello");
      expect(response.status).toBe(200);
      expect(EntrySchema.parse(await response.json())).toMatchObject({ displayName: "new.txt", size: 5 });
      expect(await read("one", "new.txt")).toBe("hello");
    });

    it("keeps, replaces or goes beside a file with the same name", async () => {
      await writeFile(join(core().media, "one", "same.txt"), "old");
      await refusal(await upload("same.txt", "new"), 409, "ALREADY_EXISTS");
      await refusal(await upload("same.txt", "new", "fail"), 409, "ALREADY_EXISTS");
      expect(await read("one", "same.txt")).toBe("old");
      const renamed = EntrySchema.parse(await (await upload("same.txt", "new", "rename")).json());
      expect(renamed.displayName).not.toBe("same.txt");
      expect(await read("one", renamed.displayName)).toBe("new");
      expect((await upload("same.txt", "newer", "overwrite")).status).toBe(200);
      expect(await read("one", "same.txt")).toBe("newer");
    });

    it("refuses a name that is none and a request without the CSRF header", async () => {
      await refusal(await upload("..", "x"), 400, "INVALID_NAME");
      const query = encodeQuery({ dir: "/media/one", name: "x.txt" });
      const missing = await core().request(`/fs/upload${query}`, { method: "PUT", body: "x" });
      await refusal(missing, 403, "PERMISSION_DENIED");
    });
  });

  describe("as a job", () => {
    const create = async (body: unknown) => {
      const response = await change(core(), "POST", "/jobs/upload", body);
      expect(response.status).toBe(200);
      return CreateUploadResponseSchema.parse(await response.json());
    };
    const start = async (dir: string, files: readonly { path: string[]; size: number }[]) => {
      const answer = await create({
        targetDir: inMedia(dir),
        files,
        folders: [["empty"]],
        conflictPolicy: "ask",
      });
      if (answer.outcome !== "started") throw new Error("The upload did not start");
      return answer.job;
    };
    const send = (id: string, index: number, body: string) =>
      core().request(`/jobs/${id}/files/${index}`, { method: "PUT", headers: BINARY, body });

    it("takes the files in order and ends with the last one", async () => {
      const files = [
        { path: ["a.txt"], size: 1 },
        { path: ["sub", "b.txt"], size: 2 },
      ];
      const job = await start("job", files);
      expect(job).toMatchObject({ kind: "upload", status: "running" });
      await refusal(await send(job.id, 1, "bb"), 400, "VALIDATION_ERROR");
      const first = UploadFileResponseSchema.parse(await (await send(job.id, 0, "a")).json());
      expect(first.job).toMatchObject({ status: "running", progress: { itemsDone: 1, bytesDone: 1 } });
      // A file that came already is answered again and not written again.
      expect((await send(job.id, 0, "z")).status).toBe(200);
      const last = UploadFileResponseSchema.parse(await (await send(job.id, 1, "bb")).json());
      expect(last.job).toMatchObject({ status: "succeeded", progress: { itemsDone: 2, bytesDone: 3 } });
      expect([await read("job", "a.txt"), await read("job", "sub", "b.txt")]).toEqual(["a", "bb"]);
      expect(await readdir(join(core().media, "job", "empty"))).toEqual([]);
    });

    it("answers which names exist before anything is created", async () => {
      await writeFile(join(core().media, "job", "there.txt"), "");
      const answer = await create({
        targetDir: inMedia("job"),
        files: [
          { path: ["new.txt"], size: 1 },
          { path: ["there.txt"], size: 1 },
        ],
        folders: [["never"]],
        conflictPolicy: "ask",
      });
      expect(answer).toEqual({ outcome: "exists", files: [1] });
      expect(await readdir(join(core().media, "job"))).not.toContain("never");
    });

    it("fails when a file has another size than announced", async () => {
      const job = await start("job", [{ path: ["short.txt"], size: 10 }]);
      const error = await refusal(await send(job.id, 0, "short"), 400, "VALIDATION_ERROR");
      expect(error.details).toMatchObject({ reason: "sizeMismatch" });
      expect((await jobIn(core(), job.id, "failed")).error?.code).toBe("VALIDATION_ERROR");
      expect(await readdir(join(core().media, "job"))).not.toContain("short.txt");
    });

    it("ends cancelled, and takes no more files", async () => {
      const job = await start("job", [{ path: ["late.txt"], size: 1 }]);
      expect((await change(core(), "POST", `/jobs/${job.id}/cancel`)).status).toBe(200);
      await jobIn(core(), job.id, "cancelled");
      expect((await send(job.id, 0, "x")).status).toBe(409);
    });

    it("fails at once when the browser goes away in the middle of a file", async () => {
      const size = 4 * 1024 * 1024;
      const job = await start("cut", [{ path: ["big.bin"], size }]);
      const target = `${core().origin}${API_PREFIX}/jobs/${job.id}/files/0`;
      const browser = request(target, {
        method: "PUT",
        headers: { ...BINARY, "content-length": size },
        agent: false,
      });
      browser.on("error", () => undefined);
      browser.write(Buffer.alloc(size / 2));
      // The core writes the file by now.
      const folder = join(core().media, "cut");
      await expect
        .poll(async () => (await readdir(folder)).filter((name) => name !== "empty"))
        .toHaveLength(1);
      browser.destroy();
      const failed = await jobIn(core(), job.id, "failed");
      expect(failed.error?.code).toBe("UPLOAD_INTERRUPTED");
      expect(await readdir(folder)).toEqual(["empty"]);
      expect((await getJob(core(), job.id)).progress.itemsDone).toBe(0);
    });
  });
});
