import { describe, expect, it } from "vitest";
import { CommandRegistry } from "../commands/command-registry.ts";
import { STATUS_COMMANDS, type StatusCommandContext } from "./status-commands.ts";
import type { StatusLineMessage } from "./status-messages.ts";

function setup(statusMessage: StatusLineMessage | null) {
  const calls: string[] = [];
  const registry = new CommandRegistry<StatusCommandContext>();
  for (const command of STATUS_COMMANDS) registry.register(command);
  const context: StatusCommandContext = {
    statusMessage,
    openStatusMessage: () => calls.push("open"),
    dismissStatusMessage: () => calls.push("dismiss"),
  };
  return { calls, registry, context };
}

describe("status line commands", () => {
  it("open the jobs list from an error, or dismiss it", async () => {
    const { calls, registry, context } = setup({ kind: "error", text: "Failed", dismissible: true });
    await registry.execute("status.openMessage", context);
    await registry.execute("status.dismissMessage", context);
    expect(calls).toEqual(["open", "dismiss"]);
  });

  it("do nothing for an info message, a standing one or none", () => {
    for (const message of [
      { kind: "info", text: "Saved", dismissible: false },
      { kind: "error", text: "Settings could not load", dismissible: false },
      null,
    ] as const) {
      const { registry, context } = setup(message);
      expect(registry.isEnabled("status.openMessage", context)).toBe(false);
      expect(registry.isEnabled("status.dismissMessage", context)).toBe(false);
    }
  });
});
