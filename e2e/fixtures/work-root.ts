import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { APIRequestContext } from "@playwright/test";

/** The writable root of the job flows (`work` in `playwright.config.ts`). */
export const WORK_ROOT = resolve(".test-tmp/e2e-work");

/** Gives the work root its known contents: `src/a.txt`, `src/b.txt`, `src/c.txt` and `dst/c.txt`. */
export function resetWorkRoot(): void {
  for (const name of readdirSync(WORK_ROOT)) rmSync(join(WORK_ROOT, name), { recursive: true, force: true });
  mkdirSync(join(WORK_ROOT, "src"));
  mkdirSync(join(WORK_ROOT, "dst"));
  writeFileSync(join(WORK_ROOT, "src", "a.txt"), "A");
  writeFileSync(join(WORK_ROOT, "src", "b.txt"), "B");
  writeFileSync(join(WORK_ROOT, "src", "c.txt"), "C");
  writeFileSync(join(WORK_ROOT, "dst", "c.txt"), "old C");
}

/** Creates `src/<name>` whose name is raw bytes (for names that are not valid UTF-8). */
export function writeRawName(folder: string, name: readonly number[], content: string): void {
  writeFileSync(Buffer.concat([Buffer.from(`${join(WORK_ROOT, folder)}/`), Buffer.from(name)]), content);
}

/** The names in a folder of the work root as raw bytes, in hex (`626164ff2e747874`). */
export function rawNames(folder: string): string[] {
  return readdirSync(join(WORK_ROOT, folder), { encoding: "buffer" })
    .map((name) => name.toString("hex"))
    .sort();
}

/** Changes the stored settings over the API, as another device would. */
export async function patchSettings(
  request: APIRequestContext,
  patch: Record<string, unknown>,
): Promise<void> {
  const current = await request.get("/api/v1/me/settings");
  const response = await request.patch("/api/v1/me/settings", {
    headers: { "x-fdash": "1", "if-match": current.headers().etag ?? "" },
    data: patch,
  });
  if (response.status() !== 200) throw new Error(`Settings not changed: ${response.status()}`);
}

/** Removes every job of earlier tests through the API, cancelling those still running. */
export async function clearJobs(request: APIRequestContext): Promise<void> {
  const headers = { "x-fdash": "1" };
  const { jobs } = (await (await request.get("/api/v1/jobs")).json()) as {
    jobs: { id: string; status: string }[];
  };
  for (const job of jobs) {
    if (["queued", "running", "waitingInput"].includes(job.status)) {
      await request.post(`/api/v1/jobs/${job.id}/cancel`, { headers });
    }
  }
  for (let attempt = 0; attempt < 50; attempt += 1) {
    const left = (await (await request.get("/api/v1/jobs")).json()) as {
      jobs: { id: string; status: string }[];
    };
    if (left.jobs.length === 0) return;
    for (const job of left.jobs) await request.delete(`/api/v1/jobs/${job.id}`, { headers });
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error("Jobs of earlier tests could not be removed");
}
