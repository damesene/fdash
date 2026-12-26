// @vitest-environment happy-dom
import type { UserSettingsSetDto } from "@fdash-app/contracts";
import { type CoreClient, type StoredUserSettings, withPatch } from "@fdash-app/web-core";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../../features/settings/use-settings.ts";
import { showSettings } from "../../test-support/settings-window.tsx";

afterEach(cleanup);

/** A core that keeps the settings; `answers` says how it takes each change (`true` when it runs out). */
function core(answers: boolean[] | ((body: object) => boolean) = [], phone: UserSettingsSetDto = {}) {
  let stored: StoredUserSettings = { revision: 1, settings: DEFAULT_SETTINGS, sets: { phone } };
  const patches: unknown[] = [];
  const client: Partial<CoreClient> = {
    getSettings: async () => ({ ok: true, value: stored }),
    updateSettings: async ({ body, query }) => {
      patches.push(query?.set === undefined ? body : { [query.set]: body });
      const accepts = typeof answers === "function" ? answers(body ?? {}) : answers.shift();
      if (accepts === false) return { ok: false, error: { kind: "network", message: "offline" } };
      stored = withPatch(stored, query?.set ?? "everywhere", body ?? {});
      return { ok: true, value: stored };
    },
  };
  return { client, patches };
}

const select = (name: string | RegExp) => screen.getByRole("combobox", { name });
const status = () => screen.getByTestId("settings-status").textContent;
const choose = (name: string | RegExp, value: string) =>
  fireEvent.change(select(name), { target: { value } });

describe("the settings", () => {
  it("save a change at once and say so", async () => {
    const { client, patches } = core();
    showSettings(client);
    expect(status()).toBe("Changes are saved at once.");
    choose("Theme", "dark");
    await waitFor(() => expect(status()).toBe("Saved"));
    expect(patches).toEqual([{ theme: "dark" }]);
    expect(select("Theme")).toHaveProperty("value", "dark");
  });

  it("say at the setting that it is not saved, and try again", async () => {
    const { client, patches } = core([false]);
    showSettings(client);
    choose("Theme", "dark");
    const problem = await screen.findByRole("alert");
    expect(problem.textContent).toContain("could not be saved");
    expect(select("Theme").getAttribute("aria-invalid")).toBe("true");
    await waitFor(() => expect(select("Theme")).toHaveProperty("value", "system"));
    fireEvent.click(within(problem).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(select("Theme")).toHaveProperty("value", "dark"));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(patches).toHaveLength(2);
  });

  it("do not say Saved while another change is not, and lead to it from anywhere", async () => {
    const { client } = core((body) => !("theme" in body));
    const { go, search, dialog } = showSettings(client);
    choose("Theme", "dark");
    await screen.findByRole("alert");
    go("Files and tabs");
    expect(screen.getByRole("alert").textContent).toContain("Not saved: Theme");
    expect(
      within(dialog()).getByRole("button", { name: "Appearance" }).getAttribute("aria-description"),
    ).toContain("Not saved");
    const hidden = screen.getByRole("switch", { name: /hidden/i });
    fireEvent.click(hidden);
    await waitFor(() => expect(hidden.getAttribute("aria-checked")).toBe("true"));
    await waitFor(() => expect(status()).toBe("Not saved"));
    search("hidden");
    fireEvent.click(await screen.findByRole("button", { name: "Show" }));
    expect(select("Theme").getAttribute("aria-invalid")).toBe("true");
  });

  it("keep what failed on a page without rows when something else is saved, and try it again", async () => {
    let isReached = false;
    const { client, patches } = core((body) => isReached || !("actionBar" in body));
    const { go } = showSettings(client, {
      commands: [{ id: "entry.copy", title: "Copy" }],
      actionBar: {
        ...{ slots: { browsing: 6, selection: 4 }, hasDraft: false, titleOf: (id) => id },
        ...{ iconOf: () => "command", pluginCommandIds: ["plugin.x.y"], registered: () => true },
      },
    });
    go("Action bar");
    const isOnBar = () => screen.queryByRole("button", { name: "Remove plugin.x.y" }) !== null;
    fireEvent.click(screen.getAllByRole("button", { name: "Add plugin.x.y" })[0] as HTMLElement);
    expect(isOnBar()).toBe(true);
    expect((await screen.findByRole("alert")).textContent).toContain("could not be saved");
    await waitFor(() => expect(isOnBar()).toBe(false));
    go("Keyboard shortcuts");
    fireEvent.click(screen.getByRole("button", { name: "Remove F5" }));
    await waitFor(() => expect(patches.at(-1)).toEqual({ keymap: { "entry.copy": [] } }));
    await waitFor(() => expect(status()).toBe("Not saved"));
    expect(screen.getByRole("alert").textContent).toContain("Not saved: Action bar");
    fireEvent.click(screen.getByRole("button", { name: "Show" }));
    isReached = true;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(status()).toBe("Saved"));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(isOnBar()).toBe(true);
  });

  it("tell each shortcut that is not saved until it is changed again or all are put back", async () => {
    const { client } = core((body) => !JSON.stringify(body).includes("entry.copy"));
    const { go } = showSettings(client, {
      commands: [
        { id: "entry.copy", title: "Copy" },
        { id: "entry.view", title: "View" },
      ],
    });
    go("Keyboard shortcuts");
    const removeFrom = (title: string) =>
      fireEvent.click(
        within(screen.getByRole("group", { name: title })).getAllByRole("button", {
          name: /^Remove/,
        })[0] as HTMLElement,
      );
    removeFrom("Copy");
    expect((await screen.findByRole("alert")).textContent).toContain("Copy: The settings could not be saved");
    removeFrom("View");
    await waitFor(() => expect(status()).toBe("Not saved"));
    expect(screen.getByRole("alert").textContent).toContain("Copy");
    fireEvent.click(screen.getByRole("button", { name: "Reset all" }));
    await waitFor(() => expect(status()).toBe("Saved"));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("tell a failure as a message when the window is closed by then", async () => {
    const answer = Promise.withResolvers<Awaited<ReturnType<CoreClient["updateSettings"]>>>();
    const notices: string[] = [];
    const { rerender } = showSettings(
      { ...core().client, updateSettings: () => answer.promise },
      { notify: (text) => notices.push(text) },
    );
    choose("Theme", "dark");
    rerender(null);
    await act(async () => answer.resolve({ ok: false, error: { kind: "network", message: "offline" } }));
    await waitFor(() => expect(notices.join()).toContain("could not be saved"));
  });

  it("tell that a change was saved on top of one made elsewhere", async () => {
    const { client, patches } = core();
    const store = client.updateSettings;
    const notices: string[] = [];
    let missed = true;
    showSettings(
      {
        ...client,
        updateSettings: async (request) => {
          if (!missed && store !== undefined) return store(request);
          missed = false;
          return { ok: false, error: { kind: "api", code: "CONFLICT", message: "", status: 409 } };
        },
      },
      { notify: (text) => notices.push(text) },
    );
    choose("Theme", "dark");
    await waitFor(() => expect(status()).toBe("Saved"));
    expect(notices.join()).toContain("changed elsewhere");
    expect(patches).toEqual([{ theme: "dark" }]);
  });

  it("keep the right button for the Total Commander mouse", async () => {
    const { client, patches } = core();
    const { go } = showSettings(client);
    go("Layout and input");
    expect(select("Right button")).toHaveProperty("disabled", false);
    choose("A click", "standard");
    await waitFor(() => expect(select("Right button")).toHaveProperty("disabled", true));
    await waitFor(() => expect(patches).toEqual([{ mouseSelection: "standard" }]));
  });

  it("choose the home folder in the folder picker", async () => {
    const { client, patches } = core();
    const { go } = showSettings(client, {
      pickFolder: async () => ({ rootId: "media", segments: ["Photos"] }),
    });
    go("Files and tabs");
    fireEvent.click(screen.getByRole("button", { name: /^Home folder: Not set/ }));
    await screen.findByRole("button", { name: /^Home folder: .*Photos/ });
    expect(patches).toEqual([{ homeFolder: { rootId: "media", segments: ["Photos"] } }]);
  });

  it("find settings, commands and pages, count them, and change them where they are found", async () => {
    const { client, patches } = core();
    const { search, dialog, go } = showSettings(client, {
      commands: [
        { id: "entry.copy", title: "Copy" },
        { id: "view.sizes", title: "Compute sizes" },
      ],
      keymap: { chordsOf: (id) => (id === "entry.copy" ? ["F5"] : []) },
    });
    search("SÍZE");
    await screen.findByRole("heading", { name: "Results for “SÍZE”" });
    expect(within(screen.getByRole("region", { name: "Appearance" })).getByRole("combobox")).toBe(
      select(/^File size/),
    );
    expect(select(/^Touch size/)).toBeTruthy();
    expect(screen.getByRole("group", { name: /^Compute size/ })).toBeTruthy();
    const category = within(dialog()).getByRole("button", { name: "Appearance" });
    expect(category.getAttribute("aria-description")).toBe("1 result");
    choose(/^File size/, "decimal");
    await waitFor(() => expect(patches).toEqual([{ sizeFormat: "decimal" }]));
    search("f5");
    expect(await screen.findByRole("group", { name: "Copy" })).toBeTruthy();
    search("licence");
    fireEvent.click(await screen.findByRole("button", { name: "Open About fdash" }));
    expect(screen.getByRole("heading", { name: "About fdash" })).toBeTruthy();
    search("nothing like this");
    await waitFor(() => expect(dialog().textContent).toContain("Nothing in the settings matches"));
    go("Appearance");
    expect(select("Theme")).toBeTruthy();
  });
});

describe("the values for the phone", () => {
  const scope = () => within(screen.getByRole("radiogroup", { name: "Values for" }));
  const isShown = (name: string) =>
    expect(scope().getByRole("radio", { name })).toHaveProperty("checked", true);
  const show = (name: string) => fireEvent.click(scope().getByRole("radio", { name }));

  it("are changed alone, marked, and put back to those of Everywhere", async () => {
    const { client, patches } = core();
    const { go, dialog } = showSettings(client);
    isShown("Everywhere");
    go("Layout and input");
    expect(dialog().textContent).toContain("These values hold on every device.");
    show("Phone");
    expect(dialog().textContent).toContain("Same as Everywhere until you change it here.");
    choose("Touch sizes", "comfortable");
    const changed = "Changed for the phone, everywhere Compact";
    expect(await screen.findByRole("combobox", { name: "Touch sizes", description: changed })).toHaveProperty(
      "value",
      "comfortable",
    );
    // The switch stays where it is on another page.
    go("Files and tabs");
    isShown("Phone");
    go("Layout and input");
    show("Everywhere");
    expect(select("Touch sizes")).toHaveProperty("value", "compact");
    fireEvent.click(screen.getByRole("button", { name: "Phone: Comfortable" }));
    isShown("Phone");
    fireEvent.click(screen.getByRole("button", { name: "Reset Touch sizes to the value of Everywhere" }));
    await waitFor(() => expect(select("Touch sizes")).toHaveProperty("value", "compact"));
    expect(screen.queryByRole("button", { name: /^Reset Touch/ })).toBeNull();
    expect(patches).toEqual([{ phone: { density: "comfortable" } }, { phone: { density: null } }]);
  });

  it("are the ones shown first on a phone", async () => {
    const { client, patches } = core();
    showSettings(client, { kind: "phone" });
    isShown("Phone");
    choose("Theme", "dark");
    await waitFor(() => expect(patches).toEqual([{ phone: { theme: "dark" } }]));
  });

  it("reset a setting of Everywhere to its default", async () => {
    const { client, patches } = core();
    showSettings(client);
    expect(screen.queryByRole("button", { name: /^Reset/ })).toBeNull();
    choose("Theme", "dark");
    fireEvent.click(await screen.findByRole("button", { name: "Reset Theme to the default" }));
    await waitFor(() => expect(patches).toEqual([{ theme: "dark" }, { theme: null }]));
    expect(select("Theme")).toHaveProperty("value", "system");
  });

  it("say at the value it belongs to that a change is not saved", async () => {
    const { client } = core([false]);
    showSettings(client);
    show("Phone");
    choose("Theme", "dark");
    expect((await screen.findByRole("alert")).textContent).toContain("could not be saved");
    show("Everywhere");
    expect(select("Theme").getAttribute("aria-invalid")).not.toBe("true");
    expect(screen.getByRole("alert").textContent).toContain("Not saved: Theme");
    fireEvent.click(screen.getByRole("button", { name: "Show" }));
    isShown("Phone");
    expect(select("Theme").getAttribute("aria-invalid")).toBe("true");
  });

  it("have shortcuts of their own, beginning with those of Everywhere", async () => {
    const { client, patches } = core();
    const { go } = showSettings(client, { commands: [{ id: "entry.copy", title: "Copy" }] });
    go("Keyboard shortcuts");
    const copy = () => within(screen.getByRole("group", { name: "Copy" }));
    show("Phone");
    fireEvent.click(copy().getByRole("button", { name: "Remove F5" }));
    await waitFor(() => expect(patches).toEqual([{ phone: { keymap: { "entry.copy": [] } } }]));
    expect(screen.getByRole("group", { description: "Changed for the phone, everywhere F5" })).toBeTruthy();
    show("Everywhere");
    expect(copy().getByRole("button", { name: "Remove F5" })).toBeTruthy();
    fireEvent.click(copy().getByRole("button", { name: "Phone: No shortcut" }));
    fireEvent.click(copy().getByRole("button", { name: "Reset Copy to the value of Everywhere" }));
    await waitFor(() => expect(patches.at(-1)).toEqual({ phone: { keymap: {} } }));
    expect(copy().getByRole("button", { name: "Remove F5" })).toBeTruthy();
  });

  it("have an action bar of their own", async () => {
    const actionBar = { browsing: ["view.refresh"], selection: [] };
    const { client, patches } = core([], { actionBar });
    const { go } = showSettings(client);
    go("Action bar");
    fireEvent.click(await screen.findByRole("button", { name: "Phone: another order" }));
    fireEvent.click(screen.getByRole("button", { name: "Same as Everywhere" }));
    await waitFor(() => expect(patches).toEqual([{ phone: { actionBar: null } }]));
    expect(screen.getByRole("button", { name: "Same as Everywhere" })).toHaveProperty("disabled", true);
  });

  it("have no switch where there are no settings", () => {
    const { go } = showSettings(core().client);
    for (const page of ["Plugins", "About fdash"]) {
      go(page);
      expect(screen.queryByRole("radiogroup", { name: "Values for" })).toBeNull();
    }
  });
});
