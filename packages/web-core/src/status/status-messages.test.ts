import { describe, expect, it } from "vitest";
import {
  dismissStatusMessage,
  nextStatusMessageChange,
  postStatusMessage,
  STATUS_ACTION_MS,
  STATUS_INFO_MS,
  statusLineMessage,
} from "./status-messages.ts";

const offline = { kind: "info", text: "Reconnecting" } as const;

describe("status line messages", () => {
  it("shows an info message for STATUS_INFO_MS, then the line returns to its count", () => {
    const posted = postStatusMessage(null, "info", "Settings saved.", 1000);
    expect(STATUS_INFO_MS).toBe(5000);
    expect(statusLineMessage(posted, [], 1000)).toEqual({
      kind: "info",
      text: "Settings saved.",
      dismissible: false,
    });
    expect(statusLineMessage(posted, [], 1000 + STATUS_INFO_MS - 1)?.text).toBe("Settings saved.");
    expect(statusLineMessage(posted, [], 1000 + STATUS_INFO_MS)).toBeNull();
    expect(nextStatusMessageChange(posted, 2000)).toBe(STATUS_INFO_MS - 1000);
    expect(nextStatusMessageChange(posted, 1000 + STATUS_INFO_MS)).toBeUndefined();
  });

  it("keeps an error until it is dismissed, and a press can dismiss it", () => {
    const posted = postStatusMessage(null, "error", "Copy failed: Permission denied.", 0);
    expect(statusLineMessage(posted, [], 60 * 60 * 1000)).toEqual({
      kind: "error",
      text: "Copy failed: Permission denied.",
      dismissible: true,
    });
    expect(nextStatusMessageChange(posted, 10)).toBeUndefined();
    expect(dismissStatusMessage(posted, posted.id)).toBeNull();
  });

  it("replaces the older message with a newer one; dismissing the older one keeps the newer", () => {
    const error = postStatusMessage(null, "error", "Upload failed.", 0);
    const info = postStatusMessage(error, "info", "Bookmark added.", 10);
    expect(info.id).not.toBe(error.id);
    expect(statusLineMessage(info, [], 20)?.text).toBe("Bookmark added.");
    expect(dismissStatusMessage(info, error.id)).toBe(info);
  });

  it("shows a standing message while nothing was posted or the posted one went", () => {
    expect(statusLineMessage(null, [offline], 0)).toEqual({ ...offline, dismissible: false });
    const posted = postStatusMessage(null, "info", "Path copied.", 0);
    expect(statusLineMessage(posted, [offline], 1)?.text).toBe("Path copied.");
    expect(statusLineMessage(posted, [offline], STATUS_INFO_MS)?.text).toBe("Reconnecting");
    expect(statusLineMessage(null, [], 0)).toBeNull();
  });

  it("carries a message's action and shows it STATUS_ACTION_MS", () => {
    const undo = { label: "Undo", commandId: "tabSet.undo" };
    const posted = postStatusMessage(null, "info", "Tab set “Work” opened.", 0, undo);
    expect(STATUS_ACTION_MS).toBeGreaterThan(STATUS_INFO_MS);
    expect(statusLineMessage(posted, [], STATUS_INFO_MS)).toEqual({
      kind: "info",
      text: "Tab set “Work” opened.",
      dismissible: false,
      action: undo,
    });
    expect(nextStatusMessageChange(posted, 1000)).toBe(STATUS_ACTION_MS - 1000);
    expect(statusLineMessage(posted, [], STATUS_ACTION_MS)).toBeNull();
    // A newer message without an action replaces it, and its button with it.
    expect(statusLineMessage(postStatusMessage(posted, "info", "Done.", 1), [], 2)).not.toHaveProperty(
      "action",
    );
  });
});
