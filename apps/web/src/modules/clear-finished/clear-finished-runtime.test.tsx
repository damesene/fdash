// @vitest-environment happy-dom
import type { JobDto } from "@fdash-app/contracts";
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WorkspaceStore } from "../../features/workspace/workspace-store.ts";
import { testModuleHost } from "../../test-support/module-host.ts";
import { renderWithApp } from "../../test-support/render.tsx";
import { iconOf } from "../../ui/command-icon.ts";
import { ClearFinishedRuntime } from "./clear-finished-runtime.ts";

afterEach(cleanup);

const done: JobDto = {
  id: "d",
  kind: "plan",
  status: "succeeded",
  label: { kind: "text", text: "Job d" },
  progress: { phase: "working", bytesDone: 0, itemsDone: 0 },
  createdAt: 1,
  attempt: 1,
};

function setup(fail = false) {
  const client = {
    clearFinishedJobs: vi.fn(async () =>
      fail
        ? { ok: false as const, error: { kind: "network" as const, message: "Offline" } }
        : { ok: true as const, value: { removed: 1 } },
    ),
  };
  const notices: string[] = [];
  const reloads: string[] = [];
  const ran: string[] = [];
  const runtime: ClearFinishedRuntime = new ClearFinishedRuntime(
    testModuleHost(new WorkspaceStore(), {
      client,
      jobs: () => [done],
      notify: (message) => void notices.push(message),
      reloadJobs: () => void reloads.push("jobs"),
      run: (id) => {
        ran.push(id);
        void runtime.commands.find((command) => command.id === id)?.run({} as never);
      },
      commandState: (id) => ({
        enabled: runtime.commands.find((command) => command.id === id)?.isEnabled?.({} as never) ?? false,
        icon: iconOf(undefined),
      }),
    }),
  );
  return { runtime, client, notices, reloads, ran };
}

describe("Clear finished in the shell", () => {
  it("draws its button on the jobs list's heading row; a press clears on the core and reads the jobs again", async () => {
    const { runtime, client, reloads, ran } = setup();
    renderWithApp(<>{runtime.jobsHeading()}</>);
    const button = screen.getByRole("button", { name: "jobs.clearFinished" });
    expect(button.hasAttribute("disabled")).toBe(false);
    fireEvent.click(button);
    expect(ran).toEqual(["jobs.clearFinished"]);
    await vi.waitFor(() => expect(reloads).toEqual(["jobs"]));
    expect(client.clearFinishedJobs).toHaveBeenCalledTimes(1);
  });

  it("shows a failure in the status line and reads nothing again", async () => {
    const { runtime, notices, reloads } = setup(true);
    await runtime.commands[0]?.run({} as never);
    await vi.waitFor(() => expect(notices).toEqual(["jobs.actionFailed"]));
    expect(reloads).toEqual([]);
  });
});
