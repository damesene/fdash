import type { JobDto } from "@fdash-app/contracts";
import { describe, expect, it, vi } from "vitest";
import { WorkspaceStore } from "../../features/workspace/workspace-store.ts";
import { testModuleHost } from "../../test-support/module-host.ts";
import { RetryRuntime } from "./retry-runtime.ts";

const job = (id: string, status: JobDto["status"]): JobDto => ({
  id,
  kind: "plan",
  status,
  label: { kind: "text", text: `Job ${id}` },
  progress: { phase: "working", bytesDone: 0, itemsDone: 0 },
  createdAt: 1,
  attempt: 1,
});

function setup(fail = false) {
  const reply = (id: string) =>
    fail
      ? { ok: false as const, error: { kind: "network" as const, message: "Offline" } }
      : { ok: true as const, value: job(id, "queued") };
  const client = {
    retryJob: vi.fn(async ({ params }: { params: { id: string } }) => reply(params.id)),
    resumeJob: vi.fn(async ({ params }: { params: { id: string } }) => reply(params.id)),
  };
  const notices: string[] = [];
  const reloads: string[] = [];
  const runtime = new RetryRuntime(
    testModuleHost(new WorkspaceStore(), {
      client,
      jobs: () => [job("f", "failed"), job("i", "interrupted")],
      notify: (message) => void notices.push(message),
      reloadJobs: () => void reloads.push("jobs"),
    }),
  );
  const retry = (targetJobId: string) =>
    runtime.commands.find((command) => command.id === "job.retry")?.run({ targetJobId } as never);
  return { client, notices, reloads, retry };
}

describe("Retry in the shell", () => {
  it("runs a failed job again, resumes an interrupted one, and reads the jobs again", async () => {
    const { client, reloads, retry } = setup();
    await retry("f");
    await retry("i");
    await vi.waitFor(() => expect(reloads).toEqual(["jobs", "jobs"]));
    expect(client.retryJob).toHaveBeenCalledWith({ params: { id: "f" } });
    expect(client.resumeJob).toHaveBeenCalledWith({ params: { id: "i" } });
  });

  it("shows a failure in the status line", async () => {
    const { notices, reloads, retry } = setup(true);
    await retry("f");
    await vi.waitFor(() => expect(notices).toEqual(["jobs.actionFailed"]));
    expect(reloads).toEqual([]);
  });
});
