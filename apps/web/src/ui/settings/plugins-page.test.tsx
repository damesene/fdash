// @vitest-environment happy-dom
import type {
  PluginDto,
  PluginSettingsResponseDto,
  RestartStateDto,
  StagedPluginDto,
} from "@fdash-app/contracts";
import type { CoreClient, UploadFile } from "@fdash-app/web-core";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { showSettings } from "../../test-support/settings-window.tsx";

afterEach(cleanup);

const enabled: PluginDto = {
  id: "checksum",
  name: "Checksums",
  version: "1.0.0",
  source: "builtin",
  status: "enabled",
  permissions: { fs: "read", network: [] },
  commands: [],
};
const crashed: PluginDto = {
  ...enabled,
  id: "movies",
  name: "Movies",
  source: "installed",
  status: "autoDisabled",
  reason: "Crashed 3 times in 10 minutes",
  permissions: { fs: "none", network: ["api.example.org"] },
};
const idle: RestartStateDto = { status: "idle", pendingChanges: false, runningJobs: 0, startId: "s1" };
const staged: StagedPluginDto = {
  token: "staged-token-0001",
  plugin: {
    id: "posters",
    name: "Posters",
    version: "2.0.0",
    permissions: { fs: "read", network: ["img.example.org"] },
  },
  expiresAt: 0,
};

/** A core with these plugins; records the calls the page makes. */
function core(plugins: PluginDto[], restart: RestartStateDto = idle) {
  const calls: string[] = [];
  const client: Partial<CoreClient> = {
    listPlugins: async () => ({ ok: true, value: { plugins, restartRequired: restart.pendingChanges } }),
    getRestartState: async () => ({ ok: true, value: restart }),
    enablePlugin: async ({ params: { id } }) => {
      calls.push(`enable ${id}`);
      return { ok: true, value: { ...crashed, status: "enabled" } };
    },
    installPlugin: async (file) => {
      calls.push(`upload ${file.name}`);
      return { ok: true, value: staged };
    },
    confirmPluginInstall: async ({ params: { token } }) => {
      calls.push(`confirm ${token}`);
      return { ok: true, value: { plugin: enabled, effective: "afterRestart" } };
    },
    removePlugin: async ({ params: { id }, query }) => {
      calls.push(`remove ${id} ${query?.deleteData === "true"}`);
      return { ok: true, value: { plugin: crashed, effective: "afterRestart" } };
    },
    requestRestart: async ({ body: { mode } }) => {
      calls.push(`restart ${mode}`);
      return { ok: true, value: { ...idle, status: "restarting", mode, requestedAt: 1 } };
    },
    cancelRestart: async () => {
      calls.push("cancel restart");
      return { ok: true, value: idle };
    },
  };
  return { calls, client };
}

function show(client: Partial<CoreClient>, files: readonly UploadFile[] = []) {
  const notices: string[] = [];
  const settings = showSettings(client, {
    pickFiles: async () => files,
    notify: (text) => notices.push(text),
  });
  settings.go("Plugins");
  return { notices, ...settings };
}

/** The entry of a plugin in the list. */
const entry = (name: string) => screen.findByRole("region", { name });
/** Opens the page of a plugin. */
const openPlugin = async (name: string) =>
  fireEvent.click(within(await entry(name)).getByRole("button", { name }));
/** What a screen reader says after the name of an element. */
const describedBy = (element: HTMLElement) =>
  (element.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .map((id) => element.ownerDocument.getElementById(id)?.textContent)
    .join(", ");

describe("the plugins page (brief 8.8, 11.11)", () => {
  it("opens a plugin's page: a key is only set or not, each setting is saved on its own", async () => {
    const { calls, client } = core([{ ...crashed, hasSettings: true }]);
    const patches: unknown[] = [];
    const schema: PluginSettingsResponseDto["schema"] = {
      type: "object",
      properties: {
        apiKey: { type: "string", title: "API key", secret: true },
        folderTemplate: { type: "string", title: "Folder name", default: "{title}" },
      },
    };
    client.getPluginSettings = async () => ({
      ok: true,
      value: { revision: 4, schema, values: {}, sets: { phone: {} }, secrets: { apiKey: false } },
    });
    client.updatePluginSettings = async ({ params: { id }, body: patch, revision }) => {
      patches.push([id, patch, revision]);
      return {
        ok: true,
        value: { revision: revision + 1, schema, values: {}, sets: { phone: {} }, secrets: { apiKey: true } },
      };
    };
    show(client);
    await openPlugin("Movies");
    const row = await screen.findByRole("group", { name: "API key" });
    const key = within(row);
    expect(row.textContent).toContain("Not set");
    fireEvent.click(key.getByRole("button", { name: "Set…" }));
    const typed = key.getByLabelText("New value of API key");
    expect(typed).toHaveProperty("type", "password");
    fireEvent.change(typed, { target: { value: "k-123" } });
    fireEvent.click(key.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(patches).toEqual([["movies", { values: { apiKey: "k-123" } }, 4]]));
    // The field is gone with what was typed, and the key can be replaced or removed.
    await key.findByRole("button", { name: "Remove" });
    expect(key.queryByLabelText("New value of API key")).toBeNull();

    const folder = screen.getByRole("textbox", { name: "Folder name" });
    expect(folder).toHaveProperty("value", "{title}");
    fireEvent.change(folder, { target: { value: "{title} ({year})" } });
    expect(patches).toHaveLength(1);
    fireEvent.keyDown(folder, { key: "Enter" });
    await waitFor(() =>
      expect(patches[1]).toEqual(["movies", { values: { folderTemplate: "{title} ({year})" } }, 5]),
    );
    expect(calls).toEqual([]);
  });

  /** The core with a plugin that has a text and a number, whose values it keeps; `accepts` a change or not. */
  function withValues(values: Record<string, string>, accepts: () => boolean = () => true) {
    const { client } = core([{ ...crashed, hasSettings: true }]);
    const schema: PluginSettingsResponseDto["schema"] = {
      type: "object",
      properties: {
        folder: { type: "string", title: "Folder name", default: "{title}" },
        count: { type: "integer", title: "Count", default: 5 },
      },
    };
    let now: PluginSettingsResponseDto = { revision: 1, schema, values, sets: { phone: {} }, secrets: {} };
    client.getPluginSettings = async () => ({ ok: true, value: now });
    client.updatePluginSettings = async ({ body, query }) => {
      if (!accepts()) return { ok: false, error: { kind: "network", message: "offline" } };
      const changed = (own: typeof now.values) =>
        Object.fromEntries(
          Object.entries({ ...own, ...body.values }).filter(([, value]) => value !== null),
        ) as typeof now.values;
      now = {
        ...{ ...now, revision: now.revision + 1 },
        ...(query?.set === undefined
          ? { values: changed(now.values) }
          : { sets: { phone: changed(now.sets.phone) } }),
      };
      return { ok: true, value: now };
    };
    return client;
  }
  const type = (field: HTMLElement, value: string) => {
    fireEvent.change(field, { target: { value } });
    fireEvent.blur(field);
  };
  const status = () => screen.getByTestId("settings-status").textContent;

  it("shows what holds in an emptied field once it is saved, also when that is what held before", async () => {
    show(withValues({}));
    await openPlugin("Movies");
    const folder = await screen.findByRole("textbox", { name: "Folder name" });
    type(folder, "");
    await waitFor(() => expect(status()).toBe("Saved"));
    await waitFor(() => expect(folder).toHaveProperty("value", "{title}"));
    // For the phone that is the value of Everywhere.
    type(folder, "abc");
    fireEvent.click(await screen.findByRole("radio", { name: "Phone" }));
    const onPhone = screen.getByRole("textbox", { name: "Folder name" });
    await waitFor(() => expect(onPhone).toHaveProperty("value", "abc"));
    type(onPhone, "");
    await waitFor(() => expect(onPhone).toHaveProperty("value", "abc"));
    expect(status()).toBe("Saved");
  });

  it("is searched with one request for the settings of all plugins", async () => {
    const client = withValues({});
    const read = client.getPluginSettings;
    let requests = 0;
    client.listPluginSettings = async () => {
      requests += 1;
      const answer = await read?.({ params: { id: "movies" } });
      if (answer?.ok !== true) throw new Error("No settings");
      return { ok: true, value: { items: [{ pluginId: "movies", settings: answer.value }] } };
    };
    const { search } = show(client);
    search("folder name");
    expect(await screen.findByRole("textbox", { name: "Folder name" })).toHaveProperty("value", "{title}");
    expect(requests).toBe(1);
  });

  it("keeps what was typed and is not saved, also when its page is left", async () => {
    let isReached = false;
    const { go } = show(withValues({}, () => isReached));
    await openPlugin("Movies");
    type(await screen.findByRole("textbox", { name: "Count" }), "many");
    type(screen.getByRole("textbox", { name: "Folder name" }), "abc");
    await waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(2));
    go("Appearance");
    expect(screen.getByRole("alert").textContent).toContain("Not saved: Movies: Folder name");
    fireEvent.click(screen.getByRole("button", { name: "Show" }));
    const folder = await screen.findByRole("textbox", { name: "Folder name" });
    expect(folder).toHaveProperty("value", "abc");
    expect(screen.getByRole("textbox", { name: "Count" })).toHaveProperty("value", "many");
    isReached = true;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(folder.getAttribute("aria-invalid")).not.toBe("true"));
    expect(folder).toHaveProperty("value", "abc");
    expect(status()).toBe("Not saved");
    type(screen.getByRole("textbox", { name: "Count" }), "");
    await waitFor(() => expect(status()).toBe("Saved"));
    await waitFor(() => expect(screen.getByRole("textbox", { name: "Count" })).toHaveProperty("value", "5"));
  });

  it("lists each plugin with why it does not run and a switch; its page has the facts and the actions", async () => {
    const { calls, client } = core([enabled, crashed]);
    show(client);
    const movies = await entry("Movies");
    expect(movies.textContent).toContain("Disabled after repeated crashes: Crashed 3 times in 10 minutes");
    const on = within(movies).getByRole("switch", { name: "Movies" });
    expect(on.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(on);
    await waitFor(() => expect(calls).toEqual(["enable movies"]));
    await openPlugin("Movies");
    expect(screen.getAllByRole("definition").map((fact) => fact.textContent)).toEqual([
      "1.0.0",
      "Installed from a file",
      "Connect to api.example.org from the server",
      "Disabled after repeated crashes: Crashed 3 times in 10 minutes",
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Back to the plugins" }));
    await openPlugin("Checksums");
    expect(screen.queryByRole("button", { name: "Remove…" })).toBeNull();
  });

  it("marks the built-in plugins, for the eye, for a screen reader and for the search", async () => {
    const { client } = core([enabled, crashed]);
    const { search } = show(client);
    const checksums = await entry("Checksums");
    expect(checksums.textContent).toContain("Built in");
    expect(describedBy(checksums)).toBe("1.0.0, Built in");
    expect(describedBy(within(checksums).getByRole("button", { name: "Checksums" }))).toContain("Built in");
    expect((await entry("Movies")).textContent).not.toContain("Built in");
    search("built in");
    await waitFor(() => expect(screen.queryByRole("region", { name: "Movies" })).toBeNull());
    expect(await entry("Checksums")).toBeTruthy();
  });

  it("shows a package's permissions and the trust statement before it installs anything", async () => {
    const { calls, client } = core([enabled]);
    const { dialog, notices } = show(client, [{ name: "posters.fdplug", size: 10 }]);
    fireEvent.click(await within(dialog()).findByRole("button", { name: "Install from file…" }));
    const confirm = await screen.findByRole("dialog", { name: "Install Posters 2.0.0?" });
    expect(confirm.textContent).toContain("Read your files");
    expect(confirm.textContent).toContain("Connect to img.example.org from the server");
    expect(confirm.textContent).toContain("its network permissions cannot be enforced");
    expect(calls).toEqual(["upload posters.fdplug"]);
    fireEvent.click(within(confirm).getByRole("button", { name: "Install" }));
    await waitFor(() => expect(calls).toContain("confirm staged-token-0001"));
    expect(notices).toEqual(["Posters installs after a restart"]);
  });

  it("uploads the chosen file whatever its name, as fdash goes by the content", async () => {
    const { calls, client } = core([enabled]);
    const { dialog } = show(client, [{ name: "posters.zip", size: 10 }]);
    fireEvent.click(await within(dialog()).findByRole("button", { name: "Install from file…" }));
    await screen.findByRole("dialog", { name: "Install Posters 2.0.0?" });
    expect(calls).toEqual(["upload posters.zip"]);
  });

  it("asks whether to delete a removed plugin's data", async () => {
    const { calls, client } = core([crashed]);
    show(client);
    await openPlugin("Movies");
    fireEvent.click(screen.getByRole("button", { name: "Remove…" }));
    const ask = screen.getByRole("dialog", { name: "Remove Movies?" });
    fireEvent.click(within(ask).getByRole("checkbox", { name: "Also delete its settings and stored data" }));
    fireEvent.click(within(ask).getByRole("button", { name: "Remove" }));
    await waitFor(() => expect(calls).toEqual(["remove movies true"]));
  });

  it("labels pending changes and offers the restart while they wait", async () => {
    const installing: PluginDto = {
      ...crashed,
      status: "disabled",
      pending: { kind: "install", version: "1.0.0" },
    };
    const { calls, client } = core([installing], { ...idle, pendingChanges: true });
    const { dialog } = show(client);
    const notice = await within(dialog()).findByRole("region", {
      name: "Changes take effect after a restart",
    });
    expect(within(dialog()).getByRole("region", { name: "Movies" }).textContent).toContain(
      "Installs after restart",
    );
    fireEvent.click(within(notice).getByRole("button", { name: "After jobs finish" }));
    await waitFor(() => expect(calls).toEqual(["restart afterJobs"]));
  });

  it("offers to cancel a scheduled restart", async () => {
    const scheduled: RestartStateDto = {
      ...idle,
      status: "scheduled",
      mode: "afterJobs",
      requestedAt: 1,
      runningJobs: 2,
    };
    const { calls, client } = core([enabled], scheduled);
    const { dialog } = show(client);
    const notice = await within(dialog()).findByRole("region", {
      name: "Changes take effect after a restart",
    });
    expect(notice.textContent).toContain("2 running");
    fireEvent.click(within(notice).getByRole("button", { name: "Cancel scheduled restart" }));
    await waitFor(() => expect(calls).toEqual(["cancel restart"]));
  });
});
