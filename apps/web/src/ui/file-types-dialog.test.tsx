// @vitest-environment happy-dom
import type { PluginDto } from "@fdash-app/contracts";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_SETTINGS } from "../features/settings/use-settings.ts";
import { renderWithApp } from "../test-support/render.tsx";
import { FileTypesDialog } from "./file-types-dialog.tsx";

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
  const onClose = vi.fn();
  renderWithApp(
    <FileTypesDialog input="fine" sections={<section aria-label="Module section" />} onClose={onClose} />,
    {
      listPlugins: async () => ({ ok: true, value: { plugins: [...PLUGINS], restartRequired: false } }),
      getSettings: async () => ({
        ok: true,
        value: {
          revision: 1,
          settings: { ...DEFAULT_SETTINGS, defaultViewers },
          sets: { phone: {} },
          syncedAt: 0,
        },
      }),
    },
  );
  return onClose;
}

describe("FileTypesDialog", () => {
  it("shows each file type with its extensions, plugin and viewers, the default marked", async () => {
    show();
    const dialog = screen.getByRole("dialog", { name: "File types" });
    const text = await within(dialog).findByRole("region", { name: "Text" });
    expect(text.textContent).toContain(".txt, .log");
    expect(text.textContent).toContain("File types (built in)");
    expect(text.textContent).toContain("Text (default for .txt); Hex (default for .log)");
    expect(within(dialog).getByRole("region", { name: "Module section" })).toBeTruthy();
  });

  it("follows the user's Always use choice", async () => {
    show({ ".log": "text-viewer.text" });
    const text = await screen.findByRole("region", { name: "Text" });
    await waitFor(() => expect(text.textContent).toContain("Text (default); Hex"));
  });
});
