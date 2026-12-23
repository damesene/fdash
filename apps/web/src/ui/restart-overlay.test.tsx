// @vitest-environment happy-dom
import type { RestartStateDto } from "@fdash-app/contracts";
import type { CoreClient } from "@fdash-app/web-core";
import { cleanup, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { renderWithApp } from "../test-support/render.tsx";
import { RestartOverlay } from "./restart-overlay.tsx";

afterEach(cleanup);

describe("RestartOverlay (brief 11.11)", () => {
  it("covers the app while fdash restarts and reloads once the core answers with a new start", async () => {
    let state: RestartStateDto = {
      status: "restarting",
      mode: "now",
      requestedAt: 1,
      pendingChanges: true,
      runningJobs: 0,
      startId: "before",
    };
    const client: Partial<CoreClient> = { getRestartState: async () => ({ ok: true, value: state }) };
    let reloads = 0;
    renderWithApp(<RestartOverlay onReload={() => (reloads += 1)} />, client);
    const overlay = await screen.findByRole("alertdialog", { name: "Restarting…" });
    // Modal (m6-accessibility L1): it holds the focus while the app cannot be used.
    await waitFor(() => expect(overlay.contains(overlay.ownerDocument.activeElement)).toBe(true));
    expect(reloads).toBe(0);
    state = { status: "idle", pendingChanges: false, runningJobs: 0, startId: "after" };
    // The overlay asks again every second until the new start answers.
    await waitFor(() => expect(reloads).toBe(1), { timeout: 3000 });
  });

  it("shows nothing while no restart runs", async () => {
    const idle: RestartStateDto = { status: "idle", pendingChanges: false, runningJobs: 0, startId: "s" };
    let asked = 0;
    renderWithApp(<RestartOverlay onReload={() => undefined} />, {
      getRestartState: async () => {
        asked += 1;
        return { ok: true, value: idle };
      },
    });
    await waitFor(() => expect(asked).toBe(1));
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });
});
