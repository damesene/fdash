import type { PluginDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { DEFAULT_ACTION_BAR_ORDER } from "../../commands/action-bar-order.ts";
import type { CommandGroup } from "../../commands/command-group.ts";
import type { CommandLook } from "../../commands/command-look.ts";
import { groupedTitle } from "../../commands/grouped-title.ts";
import { FILE_MENU_COMMAND_IDS, type MenuEntry, type MenuState, menuEntries } from "../../commands/menus.ts";
import { pluginCommandId } from "../../commands/plugin-command-id.ts";
import { pluginCommands } from "../../plugins/plugin-commands.ts";
import { ENABLED_MODULES } from "../registry.ts";
import { categoryGroups, pluginCategories } from "./command-category.ts";

type CommandDto = PluginDto["commands"][number];

const command = (id: string, title: string, category?: string): CommandDto => ({
  id,
  title,
  placements: ["contextMenu", "palette"],
  keys: [],
  ...(category === undefined ? {} : { category }),
});

const plugin = (
  id: string,
  commands: readonly CommandDto[],
  categories?: PluginDto["categories"],
  status: PluginDto["status"] = "enabled",
): PluginDto => ({
  id,
  name: id,
  version: "1.0.0",
  source: "builtin",
  status,
  permissions: { fs: "read", network: [] },
  commands: [...commands],
  ...(categories === undefined ? {} : { categories }),
});

const ZIP = plugin("archive-zip", [
  command("archive-zip.unpack", "Unpack", "archive"),
  command("archive-zip.unpack-here", "Unpack here", "archive"),
  command("archive-zip.unpack-to-folder", "Unpack to folder", "archive"),
  command("archive-zip.pack", "Pack into zip", "archive"),
]);
const CHECKSUM = plugin("checksum", [command("checksum.sha256", "SHA-256 checksums", "checksum")]);
const TOOLS = plugin("tools", [command("tools.zap", "Zap")]);

/** The file menu of the given plugins' commands, those in `enabled` able to run (their when clause holds). */
function fileMenu(
  plugins: readonly PluginDto[],
  enabled: (id: string) => boolean = () => true,
): readonly MenuEntry[] {
  const commands = new Map(pluginCommands(plugins).map((each) => [each.id, each]));
  const state: MenuState = {
    selectionMode: false,
    selectionCount: 1,
    hasDraft: false,
    actionBar: { order: DEFAULT_ACTION_BAR_ORDER, slots: { browsing: 7, selection: 6 } },
    isEnabled: (id) => !commands.has(id) || enabled(id),
    lookOf: (id): CommandLook => {
      const found = commands.get(id);
      return found === undefined
        ? { titleKey: id, icon: "command", fromPlugin: false }
        : {
            titleKey: found.titleKey,
            ...(found.title === undefined ? {} : { title: found.title }),
            icon: "command",
            fromPlugin: true,
          };
    },
    pluginCommandIds: [...commands.keys()],
    groupOf: (id) => commands.get(id)?.group,
    titleOf: (look) => look.title ?? `t:${look.titleKey}`,
  };
  return menuEntries("file", state, () => []);
}

/** A menu as text: commands by title, submenus as `Title > [children]`, separators as `---`. */
function shape(entries: readonly MenuEntry[]): readonly unknown[] {
  return entries.flatMap((entry) => {
    const separator = entry.separatorBefore === true ? ["---"] : [];
    const title = entry.look.title ?? `t:${entry.look.titleKey}`;
    return entry.kind === "command"
      ? [...separator, title]
      : [...separator, { [title]: entry.children.map((child) => child.look.title) }];
  });
}

/** The core's part: the file menu's commands with the entries feature modules add (each tests its own place). */
const corePart = (entries: readonly MenuEntry[]) =>
  entries.filter((entry) => entry.kind === "command" && !entry.look.fromPlugin);
const pluginPart = (entries: readonly MenuEntry[]) => shape(entries).slice(corePart(entries).length);

describe("command categories in menus (owner decision 2026-12-21)", () => {
  it("lists the core's commands, a separator, then a category of two or more commands as a submenu", () => {
    const entries = fileMenu([ZIP, CHECKSUM, TOOLS]);
    const moduleIds = new Set(ENABLED_MODULES.menus.map((entry) => entry.commandId));
    expect(
      corePart(entries)
        .map((entry) => (entry.kind === "command" ? entry.commandId : ""))
        .filter((id) => !moduleIds.has(id)),
    ).toEqual(FILE_MENU_COMMAND_IDS);
    expect(pluginPart(entries)).toEqual([
      "---",
      { "t:commandCategories.archive": ["Pack into zip", "Unpack", "Unpack here", "Unpack to folder"] },
      // A category with one command shows it inline, at the category's place by its title.
      "SHA-256 checksums",
      "Zap",
    ]);
    const archive = entries.find((entry) => entry.kind === "submenu");
    expect(archive).toMatchObject({
      kind: "submenu",
      id: "archive",
      look: { titleKey: "commandCategories.archive", icon: "archive", fromPlugin: false },
    });
  });

  it("keeps each command's shortcut hint and run id on the leaf items", () => {
    const commands = pluginCommands([ZIP]);
    const entries = menuEntries(
      "file",
      {
        selectionMode: false,
        selectionCount: 1,
        hasDraft: false,
        actionBar: { order: DEFAULT_ACTION_BAR_ORDER, slots: { browsing: 7, selection: 6 } },
        isEnabled: () => true,
        lookOf: (id) => ({ titleKey: id, title: id, icon: "command", fromPlugin: true }),
        pluginCommandIds: commands.map((each) => each.id),
        groupOf: (id) => commands.find((each) => each.id === id)?.group,
      },
      (id) => (id === pluginCommandId("archive-zip.unpack-here") ? ["Alt+F9"] : []),
    );
    const submenu = entries.find((entry) => entry.kind === "submenu");
    const here =
      submenu?.kind === "submenu" ? submenu.children.find((child) => child.shortcut !== null) : undefined;
    expect(here).toMatchObject({ commandId: pluginCommandId("archive-zip.unpack-here"), shortcut: "Alt+F9" });
  });

  it("follows the when clauses: hidden commands leave the submenu, and one left shows inline", () => {
    const onlyPack = (id: string) => !id.includes("unpack");
    expect(pluginPart(fileMenu([ZIP], onlyPack))).toEqual(["---", "Pack into zip"]);
    expect(pluginPart(fileMenu([ZIP], () => false))).toEqual([]);
    expect(pluginPart(fileMenu([ZIP], (id) => id.endsWith(".pack") || id.endsWith(".unpack")))).toEqual([
      "---",
      { "t:commandCategories.archive": ["Pack into zip", "Unpack"] },
    ]);
  });

  it("joins commands of different plugins that share a category in one submenu", () => {
    const sevenZip = plugin("archive-7z", [command("archive-7z.unpack", "Unpack 7z", "archive")]);
    expect(
      pluginPart(
        fileMenu([
          sevenZip,
          CHECKSUM,
          plugin("archive-zip", [command("archive-zip.pack", "Pack into zip", "archive")]),
        ]),
      ),
    ).toEqual([
      "---",
      { "t:commandCategories.archive": ["Pack into zip", "Unpack 7z"] },
      "SHA-256 checksums",
    ]);
  });

  it("lists plugin commands flat without categories, still after a separator", () => {
    const flat = fileMenu(
      [ZIP, TOOLS].map((each) => ({
        ...each,
        commands: each.commands.map(({ category: _c, ...rest }) => rest),
      })),
    );
    expect(pluginPart(flat)).toEqual([
      "---",
      "Pack into zip",
      "Unpack",
      "Unpack here",
      "Unpack to folder",
      "Zap",
    ]);
  });
});

describe("which declaration names a category", () => {
  const media = (pluginId: string, title: string, iconSvg?: string) =>
    plugin(
      pluginId,
      [command(`${pluginId}.play`, `Play ${pluginId}`, "media")],
      [{ id: "media", title, ...(iconSvg === undefined ? {} : { iconSvg }) }],
    );

  it("draws a well-known category with fdash's translated title and icon, whatever a plugin declares", () => {
    const declared = plugin(
      "zip2",
      [command("zip2.x", "X", "archive")],
      [{ id: "archive", title: "Mine", iconSvg: "<svg/>" }],
    );
    expect(pluginCategories([declared]).get("archive")).toEqual({
      id: "archive",
      look: { titleKey: "commandCategories.archive", icon: "archive", fromPlugin: false },
    });
  });

  it("takes the first declaring plugin by id, enabled ones only, with its own title and icon", () => {
    const categories = pluginCategories([
      media("zeta", "Zeta media"),
      media("alpha", "Alpha media", "<svg a/>"),
    ]);
    expect(categories.get("media")).toEqual<CommandGroup>({
      id: "media",
      look: {
        titleKey: "media",
        title: "Alpha media",
        icon: "category",
        iconSvg: "<svg a/>",
        fromPlugin: true,
      },
    });
    const commands = pluginCommands([
      media("zeta", "Zeta media"),
      { ...media("alpha", "Alpha media"), status: "disabled" },
    ]);
    expect(commands.map((each) => each.group?.look.title)).toEqual(["Zeta media"]);
  });

  it("titles a category nobody declares from its id", () => {
    const tools = plugin("tools", [command("tools.a", "A", "my-tools")]);
    expect(pluginCategories([tools]).get("my-tools")?.look).toEqual({
      titleKey: "my-tools",
      title: "My tools",
      icon: "category",
      fromPlugin: true,
    });
  });

  it("groups the commands while the module is on, and none without it", () => {
    expect(ENABLED_MODULES.pluginCommandGroups).toContain(categoryGroups);
    expect(pluginCommands([ZIP, CHECKSUM], []).map((each) => each.group)).toEqual([
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
    ]);
  });
});

describe("flat lists of every command", () => {
  it("show 'Category › Title' for a command in a category, else the title", () => {
    const [unpack] = pluginCommands([ZIP]);
    const translate = (key: string) => (key === "commandCategories.archive" ? "Archive" : key);
    expect(groupedTitle(translate, unpack, "x")).toBe("Archive › Unpack");
    const [zap] = pluginCommands([TOOLS]);
    expect(groupedTitle(translate, zap, "x")).toBe("Zap");
    expect(groupedTitle(translate, undefined, "gone")).toBe("gone");
  });
});
