// @vitest-environment happy-dom
import {
  type CoreClient,
  decodeActionBarOrder,
  type StoredUserSettings,
  withPatch,
} from "@fdash-app/web-core";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../../features/settings/use-settings.ts";
import { showSettings } from "../../test-support/settings-window.tsx";
import { moveWithKeys } from "../../test-support/sortable-list.ts";

afterEach(cleanup);

type Answer = "stored" | "lost" | "conflict";

/** A core that takes its time: each change waits until `answer` says how it ends. */
function slowCore() {
  let stored: StoredUserSettings = { revision: 1, settings: DEFAULT_SETTINGS, sets: { phone: {} } };
  const waiting: ((answer: Answer) => void)[] = [];
  const patches: unknown[] = [];
  const client: Partial<CoreClient> = {
    getSettings: async () => ({ ok: true, value: stored }),
    updateSettings: async ({ body, query }) => {
      patches.push(body);
      const answer = await new Promise<Answer>((resolve) => waiting.push(resolve));
      if (answer === "lost") return { ok: false, error: { kind: "network", message: "offline" } };
      if (answer === "conflict")
        return { ok: false, error: { kind: "api", code: "CONFLICT", message: "", status: 409 } };
      stored = {
        ...withPatch(stored, query?.set ?? "everywhere", body ?? {}),
        revision: stored.revision + 1,
      };
      return { ok: true, value: stored };
    },
  };
  return {
    client,
    patches,
    stored: () => stored,
    /** Another device changes the settings. */
    change: (settings: Partial<StoredUserSettings["settings"]>) => {
      stored = { ...stored, revision: stored.revision + 1, settings: { ...stored.settings, ...settings } };
    },
    answer: async (answer: Answer) => {
      await waitFor(() => expect(waiting).toHaveLength(1));
      await act(async () => waiting.shift()?.(answer));
    },
  };
}

const status = () => screen.getByTestId("settings-status").textContent;

describe("quick moves in the action bar", () => {
  const list = () => screen.getByRole("list", { name: "While browsing" });
  const names = () =>
    within(list())
      .getAllByRole("listitem")
      .map((row) => row.getAttribute("aria-label") ?? "");

  /** A one down, B two down, D one up, while the core has answered none of them. */
  async function threeMoves() {
    const core = slowCore();
    const { go } = showSettings(core.client);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    go("Action bar");
    const [a, b, c, d, ...others] = names() as [string, string, string, string, ...string[]];
    await moveWithKeys(list(), a, "ArrowDown", 1);
    expect(names()).toEqual([b, a, c, d, ...others]);
    await moveWithKeys(list(), b, "ArrowDown", 2);
    expect(names()).toEqual([a, c, b, d, ...others]);
    await moveWithKeys(list(), d, "ArrowUp", 1);
    const right = [a, c, d, b, ...others];
    expect(names()).toEqual(right);
    const inCore = () => decodeActionBarOrder(core.stored().settings.actionBar).browsing;
    return { core, right, inCore, before: [a, b, c, d, ...others] };
  }

  it("are each made once, in the order they were made", async () => {
    const { core, right, inCore } = await threeMoves();
    for (const _ of [1, 2, 3]) {
      await core.answer("stored");
      expect(names()).toEqual(right);
    }
    await waitFor(() => expect(status()).toBe("Saved"));
    expect(inCore()).toEqual(right);
    expect(names()).toEqual(right);
  });

  it("lose none that failed while another one followed", async () => {
    const { core, right, inCore } = await threeMoves();
    await core.answer("lost");
    expect(names()).toEqual(right);
    await core.answer("lost");
    expect(names()).toEqual(right);
    await core.answer("stored");
    await waitFor(() => expect(status()).toBe("Saved"));
    expect(inCore()).toEqual(right);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("go back together when the last one fails too, and are tried again together", async () => {
    const { core, right, inCore, before } = await threeMoves();
    for (const _ of [1, 2, 3]) await core.answer("lost");
    await waitFor(() => expect(status()).toBe("Not saved"));
    expect(names()).toEqual(before);
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await core.answer("stored");
    await waitFor(() => expect(status()).toBe("Saved"));
    expect(inCore()).toEqual(right);
    expect(names()).toEqual(right);
  });

  it("are made on the lists another device stored meanwhile", async () => {
    const { core, right, inCore } = await threeMoves();
    // The first one meets its change and is made on that once more.
    core.change({ theme: "dark" });
    await core.answer("conflict");
    for (const _ of [1, 2, 3]) await core.answer("stored");
    await waitFor(() => expect(status()).toBe("Saved"));
    expect(inCore()).toEqual(right);
    expect(core.stored().settings.theme).toBe("dark");
  });
});

describe("a shortcut that took its keys from another command", () => {
  const row = (title: string) => within(screen.getByRole("group", { name: title }));
  const press = (code: string) => {
    const dialog = screen.getByRole("dialog", { name: "Settings" });
    fireEvent.keyDown(dialog.ownerDocument.activeElement ?? dialog, { code, key: "" });
  };

  /** Copy takes F6 from Move, in one change. */
  function takeKeys() {
    const core = slowCore();
    const { go } = showSettings(core.client, {
      commands: [
        { id: "entry.copy", title: "Copy" },
        { id: "entry.move", title: "Move" },
      ],
    });
    go("Keyboard shortcuts");
    fireEvent.click(row("Copy").getByRole("button", { name: "Add shortcut" }));
    press("F6");
    fireEvent.click(row("Copy").getByRole("button", { name: "Replace" }));
    return core;
  }
  const giveMoveF9 = () => {
    fireEvent.click(row("Move").getByRole("button", { name: "Add shortcut" }));
    press("F9");
  };

  it("is still told when only the other command is changed again, and tried again alone", async () => {
    const core = takeKeys();
    await core.answer("lost");
    expect((await screen.findByRole("alert")).textContent).toContain("Copy, Move: ");
    giveMoveF9();
    await core.answer("stored");
    await waitFor(() => expect(status()).toBe("Not saved"));
    expect(screen.getByRole("alert").textContent).toMatch(/^Copy: /);
    const keysOfMove = core.stored().settings.keymap["entry.move"];
    expect(keysOfMove).toContain("F9");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await core.answer("stored");
    await waitFor(() => expect(status()).toBe("Saved"));
    expect(core.stored().settings.keymap).toEqual({ "entry.copy": ["F5", "F6"], "entry.move": keysOfMove });
  });

  it("is told without the other command when that was changed while it was on its way", async () => {
    const core = takeKeys();
    giveMoveF9();
    await core.answer("lost");
    await core.answer("stored");
    await waitFor(() => expect(status()).toBe("Not saved"));
    expect(screen.getByRole("alert").textContent).toMatch(/^Copy: /);
  });

  it("keeps its new keys when putting all back is tried again", async () => {
    const core = takeKeys();
    await core.answer("stored");
    fireEvent.click(screen.getByRole("button", { name: "Reset all" }));
    await core.answer("lost");
    await screen.findByRole("alert");
    giveMoveF9();
    await core.answer("stored");
    const keysOfMove = core.stored().settings.keymap["entry.move"];
    fireEvent.click(await screen.findByRole("button", { name: "Try again" }));
    await core.answer("stored");
    await waitFor(() => expect(status()).toBe("Saved"));
    expect(core.stored().settings.keymap).toEqual({ "entry.move": keysOfMove });
  });
});
