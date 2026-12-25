// @vitest-environment happy-dom
import type { UserSettingsDto } from "@fdash-app/contracts";
import type { CoreClient } from "@fdash-app/web-core";
import { act, cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../../features/settings/use-settings.ts";
import { showSettings } from "../../test-support/settings-window.tsx";

afterEach(cleanup);

/** A core that keeps the settings; `answers` says how it takes each change (`true` when it runs out). */
function core(answers: boolean[] = []) {
  let settings: UserSettingsDto = DEFAULT_SETTINGS;
  const patches: unknown[] = [];
  const client: Partial<CoreClient> = {
    getSettings: async () => ({ ok: true, value: { revision: 1, settings, sets: { phone: {} } } }),
    updateSettings: async ({ body }) => {
      patches.push(body);
      if (answers.shift() === false) return { ok: false, error: { kind: "network", message: "offline" } };
      settings = { ...settings, ...body } as UserSettingsDto;
      return { ok: true, value: { revision: 1, settings, sets: { phone: {} } } };
    },
  };
  return { client, patches };
}

const select = (name: string | RegExp) => screen.getByRole("combobox", { name });
const choose = (name: string | RegExp, value: string) =>
  fireEvent.change(select(name), { target: { value } });

describe("the settings", () => {
  it("save a change at once and say so", async () => {
    const { client, patches } = core();
    showSettings(client);
    expect(screen.getByRole("status").textContent).toBe("Changes are saved at once.");
    choose("Theme", "dark");
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Saved"));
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
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Saved"));
    expect(notices.join()).toContain("changed elsewhere");
    expect(patches).toEqual([{ theme: "dark" }]);
  });

  it("keep the settings of this device here, and the right button for the Total Commander mouse", async () => {
    const { client, patches } = core();
    const devices: unknown[] = [];
    const { go } = showSettings(client, { onDeviceSettings: (settings) => devices.push(settings) });
    go("Layout and input");
    expect(select("Right button")).toHaveProperty("disabled", false);
    choose("A click", "standard");
    expect(select("Right button")).toHaveProperty("disabled", true);
    choose("Panels", "single");
    expect(devices.at(-1)).toMatchObject({ mouseSelection: "standard", layout: "single" });
    await waitFor(() => expect(screen.getByRole("status").textContent).toBe("Saved"));
    expect(patches).toEqual([]);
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
