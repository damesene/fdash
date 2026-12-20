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
