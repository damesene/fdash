import { describe, expect, it } from "vitest";
import { CLIPBOARD_COMMANDS } from "../clipboard/clipboard-commands.ts";
import { JOB_CARD_COMMAND_IDS, JOB_COMMANDS, JOB_ROW_EXTRA_COMMAND_IDS } from "../jobs/job-commands.ts";
import { DISCARD_JOB_COMMAND, START_JOB_COMMAND, WAITING_JOB_COMMAND_IDS } from "../jobs/start-job.ts";
import { moduleCommandsForListing } from "../modules/index.ts";
import { VIEWER_COMMANDS } from "../plugins/viewer-commands.ts";
import { STATUS_COMMANDS } from "../status/status-commands.ts";
import { hotlistItems } from "../user-data/hotlist.ts";
import { MENU_OPENING_COMMANDS, SELECTION_MENU_COMMAND_IDS, SORT_COMMAND_IDS } from "./action-bar.ts";
import { ACTION_BAR_MODES, DEFAULT_ACTION_BAR_ORDER } from "./action-bar-order.ts";
import { FUNCTION_KEY_ENTRIES } from "./bar-items.ts";
import { BOOKMARK_COMMANDS, BOOKMARK_ROW_ITEMS } from "./bookmark-commands.ts";
import { BROWSE_COMMANDS } from "./browse-commands.ts";
import { COMMAND_ICONS, commandIcon, GENERIC_COMMAND_ICON } from "./command-icons.ts";
import type { Command } from "./command-registry.ts";
import { FILE_COMMANDS } from "./file-commands.ts";
import { APP_MENU_COMMAND_IDS, FILE_MENU_COMMAND_IDS } from "./menus.ts";
import { SHELL_COMMANDS } from "./shell-commands.ts";
import { PATH_MENU_COMMAND_IDS, TAB_MENU_COMMAND_IDS, TAB_MENU_COMMANDS } from "./tab-commands.ts";

/** Every built-in command, as the app registers them. */
const COMMANDS: readonly Command<never>[] = [
  ...BROWSE_COMMANDS,
  ...FILE_COMMANDS,
  ...JOB_COMMANDS,
  ...CLIPBOARD_COMMANDS,
  START_JOB_COMMAND,
  DISCARD_JOB_COMMAND,
  ...TAB_MENU_COMMANDS,
  ...BOOKMARK_COMMANDS,
  ...SHELL_COMMANDS,
  ...STATUS_COMMANDS,
  ...VIEWER_COMMANDS,
  ...moduleCommandsForListing(),
] as readonly Command<never>[];
const byId = new Map(COMMANDS.map((command) => [command.id, command]));

/** Listed before a command exists (none now: F3 View came with the viewer plugins, M5 L5). */
const NOT_YET_REGISTERED = new Set<string>();

/** Every list a menu, a bar or a card draws commands from. */
const LISTS: Readonly<Record<string, readonly string[]>> = {
  "file menu": FILE_MENU_COMMAND_IDS,
  "tab menu": TAB_MENU_COMMAND_IDS,
  "path menu": PATH_MENU_COMMAND_IDS,
  "sort menu": SORT_COMMAND_IDS,
  "selection menu": SELECTION_MENU_COMMAND_IDS,
  "action bar (browsing)": DEFAULT_ACTION_BAR_ORDER.browsing,
  "action bar (selection)": DEFAULT_ACTION_BAR_ORDER.selection,
  "app menu": APP_MENU_COMMAND_IDS,
  // Every command a jobs bar chip or its All jobs button runs (owner decision 2026-12-21).
  "jobs bar": [
    "job.start",
    "job.retry",
    "job.answer",
    "job.discard",
    "job.cancel",
    "job.remove",
    "job.showDetails",
    "jobs.toggle",
  ],
  "function keys": FUNCTION_KEY_ENTRIES.map((entry) => entry.commandId),
  "waiting job": WAITING_JOB_COMMAND_IDS,
  "job card": JOB_CARD_COMMAND_IDS,
  "job row": [...JOB_ROW_EXTRA_COMMAND_IDS, "job.retry", "job.answer", "job.cancel", "job.remove"],
  "jobs list": ["jobs.togglePin", "jobs.clearFinished"],
  "bookmark row": BOOKMARK_ROW_ITEMS.map((item) => item.commandId),
  hotlist: [
    ...hotlistItems([], null).map((item) => item.commandId),
    ...hotlistItems([{ path: { rootId: "r", segments: [] } }], { rootId: "r", segments: [] }).map(
      (item) => item.commandId,
    ),
  ],
};

describe("command icons", () => {
  it.each(Object.entries(LISTS))("every command of the %s is registered and has its own icon", (_, ids) => {
    const missing = ids.filter((id) => !NOT_YET_REGISTERED.has(id) && byId.get(id)?.icon === undefined);
    expect(missing).toEqual([]);
  });

  it("names only known icons, and every built-in command has one", () => {
    const known = new Set<string>(COMMAND_ICONS);
    expect(COMMANDS.filter((command) => command.icon === undefined).map((command) => command.id)).toEqual([]);
    expect(COMMANDS.filter((command) => !known.has(commandIcon(command)))).toEqual([]);
    expect(new Set(COMMAND_ICONS).size).toBe(COMMAND_ICONS.length);
  });

  it("draws the commands of one menu or bar with different icons", () => {
    const lists = [
      ...Object.entries(LISTS).filter(([name]) => name !== "hotlist"),
      ...ACTION_BAR_MODES.map((mode) => [`More (${mode})`, DEFAULT_ACTION_BAR_ORDER[mode]] as const),
    ];
    for (const [name, ids] of lists) {
      const icons = ids.map((id) => commandIcon(byId.get(id)));
      expect({ name, icons: new Set(icons).size }).toEqual({ name, icons: icons.length });
    }
    // Sort opens the sort menu: its icon differs from every sort key's.
    const sortIcons = SORT_COMMAND_IDS.map((id) => commandIcon(byId.get(id)));
    for (const id of Object.keys(MENU_OPENING_COMMANDS))
      expect(sortIcons).not.toContain(commandIcon(byId.get(id)));
  });

  it("gives a command without an icon (a plugin's) the generic one", () => {
    expect(commandIcon({})).toBe(GENERIC_COMMAND_ICON);
    expect(commandIcon(undefined)).toBe(GENERIC_COMMAND_ICON);
    expect(commandIcon({ icon: "copy" })).toBe("copy");
  });
});
