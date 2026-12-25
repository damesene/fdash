// @vitest-environment happy-dom
import type { PluginDto, RestartStateDto, StagedPluginDto } from "@fdash-app/contracts";
import type { CoreClient, UploadFile } from "@fdash-app/web-core";
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { createFormatters } from "../features/panel/format.ts";
import { DEFAULT_SETTINGS } from "../features/settings/use-settings.ts";
import { renderWithApp } from "../test-support/render.tsx";
import { PluginsDialog, type PluginsPageModules } from "./plugins-dialog.tsx";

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

const NO_MODULES: PluginsPageModules = {
  pluginsTabs: () => [],
  pluginsHeadings: () => null,
  installedPlugin: () => null,
};

function show(client: Partial<CoreClient>, files: readonly UploadFile[] = [], modules = NO_MODULES) {
  const notices: string[] = [];
  renderWithApp(
    <PluginsDialog
      onClose={() => undefined}
      pickFiles={async () => files}
      notify={(text) => notices.push(text)}
      modules={modules}
      formats={createFormatters(DEFAULT_SETTINGS)}
    />,
    client,
  );
  return { notices, dialog: () => screen.getByRole("dialog", { name: "Plugins" }) };
}

describe("PluginsDialog (brief 8.8, 11.11)", () => {
  it("opens a plugin's settings: a secret is only set or not, Save sends what changed", async () => {
    const { calls, client } = core([{ ...crashed, hasSettings: true }]);
    const patches: unknown[] = [];
    client.getPluginSettings = async () => ({
      ok: true,
      value: {
        revision: 4,
        schema: {
          type: "object",
          properties: {
            apiKey: { type: "string", title: "API key", secret: true },
            folderTemplate: { type: "string", title: "Folder name", default: "{title}" },
          },
        },
        values: {},
        sets: { phone: {} },
        secrets: { apiKey: false },
      },
    });
    client.updatePluginSettings = async ({ params: { id }, body: patch, revision }) => {
      patches.push([id, patch, revision]);
      return {
        ok: true,
        value: {
          revision: 5,
          schema: { type: "object", properties: {} },
          values: {},
          sets: { phone: {} },
          secrets: { apiKey: true },
        },
      };
    };
    const { dialog, notices } = show(client);
    const movies = await within(dialog()).findByRole("region", { name: "Movies" });
    fireEvent.click(within(movies).getByRole("button", { name: "Settings…" }));
    const page = await screen.findByRole("dialog", { name: "Settings: Movies" });
    const key = await within(page).findByLabelText("API key");
    expect(key).toHaveProperty("value", "");
    expect(page.textContent).toContain("Not set");
    expect(within(page).getByRole("textbox", { name: "Folder name" })).toHaveProperty("value", "{title}");
    fireEvent.change(key, { target: { value: "k-123" } });
    fireEvent.click(within(page).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(patches).toEqual([["movies", { values: { apiKey: "k-123" } }, 4]]));
    await waitFor(() => expect(notices).toEqual(["Settings of Movies saved."]));
    expect(calls).toEqual([]);
  });

  it("lists each plugin with its status, reason, permissions and the actions that apply", async () => {
    const { calls, client } = core([enabled, crashed]);
    const { dialog } = show(client);
    const movies = await within(dialog()).findByRole("region", { name: "Movies" });
    expect(movies.textContent).toContain("Disabled after repeated crashes: Crashed 3 times in 10 minutes");
    expect(movies.textContent).toContain("Connect to api.example.org from the server");
    const checksums = within(dialog()).getByRole("region", { name: "Checksums" });
    expect(within(checksums).queryByRole("button", { name: "Remove…" })).toBeNull();
    fireEvent.click(within(movies).getByRole("button", { name: "Enable" }));
    await waitFor(() => expect(calls).toEqual(["enable movies"]));
  });

  it("shows a package's permissions and the trust statement before it installs anything", async () => {
    const { calls, client } = core([enabled]);
    const { dialog, notices } = show(client, [{ name: "posters.fdplug", size: 10 }]);
    fireEvent.click(within(dialog()).getByRole("button", { name: "Install from file…" }));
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
    fireEvent.click(within(dialog()).getByRole("button", { name: "Install from file…" }));
    await screen.findByRole("dialog", { name: "Install Posters 2.0.0?" });
    expect(calls).toEqual(["upload posters.zip"]);
  });

  it("asks whether to delete a removed plugin's data", async () => {
    const { calls, client } = core([crashed]);
    const { dialog } = show(client);
    const movies = await within(dialog()).findByRole("region", { name: "Movies" });
    fireEvent.click(within(movies).getByRole("button", { name: "Remove…" }));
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
