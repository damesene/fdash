// @vitest-environment happy-dom
import type { PluginDto } from "@fdash-app/contracts";
import type { CoreClient } from "@fdash-app/web-core";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS } from "../../features/settings/use-settings.ts";
import { showSettings } from "../../test-support/settings-window.tsx";

afterEach(cleanup);

const base: Omit<PluginDto, "id" | "name"> = {
  version: "1.0.0",
  source: "builtin",
  status: "enabled",
  permissions: { fs: "read", network: [] },
  commands: [],
};

const PLUGINS: readonly PluginDto[] = [
  {
    ...base,
    id: "file-types",
    name: "File types",
    fileTypes: [
      { id: "text", title: "Text", extensions: [".txt", ".log"], mimeTypes: [], iconSvg: "<svg/>" },
    ],
  },
  {
    ...base,
    id: "text-viewer",
    name: "Text viewer",
    viewers: [
      {
        id: "text-viewer.text",
        title: "Text",
        page: "ui/index.html",
        fileTypes: ["text"],
        extensions: [],
        mimeTypes: [],
        mobile: true,
      },
      {
        id: "text-viewer.hex",
        title: "Hex",
        page: "ui/index.html",
        fileTypes: [],
        extensions: [".log"],
        mimeTypes: [],
        mobile: true,
      },
    ],
  },
];

function show(defaultViewers: Record<string, string> = {}) {
  const plugins = {
    listPlugins: async () => ({ ok: true, value: { plugins: [...PLUGINS], restartRequired: false } }),
  };
  const { go, dialog } = showSettings(plugins as Partial<CoreClient>, {
    settings: { ...DEFAULT_SETTINGS, defaultViewers },
    phone: { defaultViewers: { ".log": "text-viewer.hex" } },
    modules: { fileTypesSections: () => <section aria-label="Module section" /> },
  });
  go("File types");
  return { dialog };
}

describe("FileTypesPage", () => {
  it("shows each file type with its extensions, plugin and viewers, the default marked", async () => {
    show();
    const text = await screen.findByRole("region", { name: "Text" });
    expect(text.textContent).toContain(".txt, .log");
    expect(text.textContent).toContain("File types (built in)");
    expect(text.textContent).toContain("Text (default for .txt); Hex (default for .log)");
    expect(screen.getByRole("region", { name: "Module section" })).toBeTruthy();
  });

  it("follows the user's Always use choice", async () => {
    show({ ".log": "text-viewer.text" });
    const text = await screen.findByRole("region", { name: "Text" });
    await waitFor(() => expect(text.textContent).toContain("Text (default); Hex"));
  });

  it("follows the choice for the phone, which can be put back there", async () => {
    show({ ".log": "text-viewer.text" });
    const row = () => screen.getByRole("combobox", { name: ".log" });
    await waitFor(() => expect(row()).toHaveProperty("value", "text-viewer.text"));
    fireEvent.click(screen.getByRole("button", { name: "Phone: Hex" }));
    expect(row()).toHaveProperty("value", "text-viewer.hex");
    expect(screen.getByRole("region", { name: "Text" }).textContent).toContain("Hex (default for .log)");
    expect(screen.queryByRole("option", { name: "Chosen by fdash" })).toBeNull();
    expect(screen.getByRole("button", { name: "Reset .log to the value of Everywhere" })).toBeTruthy();
  });
});
