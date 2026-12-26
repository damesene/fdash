/**
 * What a web-core module contributes to the app (AGENTS.md "Features are modules"). A module is a
 * folder under `modules/` with an `index.ts`; it is wired in at one place, `modules/registry.ts`,
 * which also holds its on/off flag. The core reads the contributions of the enabled modules only:
 * default keys (`DEFAULT_DESKTOP_KEYMAP`), entries of the phone's action bar lists
 * (`DEFAULT_ACTION_BAR_ORDER`) and members of the web app manifest (read when the app is built). Commands that need the app's services are built by the app's half
 * of the module (`apps/web/src/modules/<name>`) from factories the module exports.
 *
 * The keymap and action bar shapes are written out here instead of imported from `keymap/` and
 * `commands/action-bar-order.ts`, which read the registry: the module types stay free of cycles.
 */
import type { JobDto, PluginDto } from "@fdash-app/contracts";
import type { BrowseContext } from "../commands/browse-context.ts";
import type { CommandGroup } from "../commands/command-group.ts";
import type { CommandIcon } from "../commands/command-icons.ts";
import type { Command } from "../commands/command-registry.ts";

/** A command the module adds to one of the phone's action bar lists, placed after another one. */
export interface ActionBarContribution {
  readonly mode: "browsing" | "selection";
  readonly commandId: string;
  /** The list item it follows; at the end when that item is not in the list. */
  readonly after: string;
  /** Shown only while it can run (on the bar and in More), like a plugin's command. */
  readonly onlyWhenEnabled?: boolean;
}

/**
 * A command the module adds to one of the fixed menus (the tab menu, the file menu, ...), placed
 * after another one (at the end when that item is not in the menu).
 */
export interface MenuContribution {
  readonly menu: "file" | "tab" | "path" | "app" | "sort" | "selection";
  readonly commandId: string;
  readonly after: string;
  /** Listed only while it can run (of two commands that exclude each other, the one that applies). */
  readonly onlyWhenEnabled?: boolean;
}

/** The glyph of a job action at the start of a job's tile; `tone` as ui-kit `TileAction`. */
export interface JobActionLook {
  readonly icon: CommandIcon;
  readonly tone: "primary" | "accent" | "danger";
}

/**
 * A command offered on one job (run with the job as `targetJobId`) and how it is drawn: a glyph on
 * its tile (a jobs bar chip and its jobs list row), a text button on its row or outcome card. The
 * one model of every job action: the core's (`jobs/job-actions.ts`) and the modules'.
 */
export interface JobActionContribution {
  readonly commandId: string;
  /** Key of the button's text ("Retry"); needed where it is a text button (a row's, a card's). */
  readonly textKey?: string;
  /** Key of its accessible name, naming the job with `{{label}}` ("Retry {{label}}"). */
  readonly labelKey: string;
  /**
   * Its glyph when it is the one at the start of a tile. A module's action goes there where the
   * core puts none and its `applies` holds (the first module's wins); the core places its own
   * (Start, Answer: `job-tiles.ts`) and declares no `applies`.
   */
  readonly lead?: JobActionLook & { readonly applies?: (job: JobDto) => boolean };
  /** Also a button on the job's outcome card (shown while it is enabled; the modules' first). */
  readonly card?: boolean;
}

/**
 * Groups for the enabled plugins' commands, by the command id a plugin declares
 * (`checksum.sha256`): menus list a group of two or more as a submenu, flat lists prefix the title.
 */
export type PluginCommandGroups = (plugins: readonly PluginDto[]) => ReadonlyMap<string, CommandGroup>;

/**
 * Whether a swipe to the right on the single layout's pager, as it begins on page `current`, pulls
 * in the places drawer instead of turning to the previous tab (`swipeOpensDrawer`; on the first
 * tab it always does).
 */
export type DrawerSwipe = (swipe: { readonly current: number; readonly fromLeftEdge: boolean }) => boolean;

/**
 * A setting of the module (ADR-0031, ADR-0053): an on/off choice, one of the user's settings like the app's own. Its
 * type and default are declared in contracts (`defineModuleSettings`); here is where it stands and what it is called.
 */
export interface ModuleSetting {
  /** Its name in the module's declaration. */
  readonly key: string;
  /** Key of its name in the module's strings. */
  readonly labelKey: string;
  /** The category of the settings it is shown in. */
  readonly category: "appearance" | "files" | "input";
  /** The section of that category, by the last part of its title's key (`settings.sections.<section>`). */
  readonly section: string;
}

/** Top-level members of a web app manifest, as plain JSON. */
export type WebManifestMembers = Readonly<Record<string, unknown>>;

export interface CoreModule {
  /** The module's id, the name of its folder and of its registry entry. */
  readonly id: string;
  /** Default chords of the module's commands (`DEFAULT_DESKTOP_KEYMAP` form). */
  readonly keymap?: Readonly<Record<string, readonly string[]>>;
  readonly actionBar?: readonly ActionBarContribution[];
  readonly menus?: readonly MenuContribution[];
  readonly jobActions?: readonly JobActionContribution[];
  readonly pluginCommandGroups?: PluginCommandGroups;
  readonly drawerSwipe?: DrawerSwipe;
  /** The module's settings (shown among the app's). */
  readonly settings?: readonly ModuleSetting[];
  /**
   * Members the module adds to the web app manifest (`share_target`, for example). The manifest is
   * generated when the app is built (`apps/web/vite.config.ts`), so they reach the browser only
   * while the module is switched on; a later module's member of the same name wins.
   */
  readonly webManifest?: WebManifestMembers;
  /**
   * The module's commands, built for the services the app's half of the module passes (each module
   * names its own; `never` here so any factory fits). Lists of every command (icons, the shortcuts
   * page) read ids, titles and icons from it.
   */
  readonly commands?: (controls: never) => readonly Command<BrowseContext>[];
}

/** A registered module and whether it is switched on. */
export interface ModuleEntry {
  readonly module: CoreModule;
  /** Off: the module contributes nothing (no commands, keys, action bar entries or UI). */
  readonly enabled: boolean;
}
