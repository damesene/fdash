import type { ShortcutGroup } from "../keymap/shortcut-groups.ts";
import type { CommandGroup } from "./command-group.ts";
import type { CommandIcon } from "./command-icons.ts";
import { type CommandVariant, commandLook, lookTitle } from "./command-look.ts";

/**
 * User actions are commands with ids (architecture principle 7). Keyboard shortcuts, menus, the
 * command palette and toolbar buttons all resolve to a command id and run it through the registry;
 * React components never implement actions themselves.
 */

export interface Command<Context> {
  /** Stable, namespaced id, e.g. `panel.focusOther` or `plugin.<pluginId>.<name>`. */
  readonly id: string;
  /** i18next key of the title shown in menus, the palette and the function-key bar. */
  readonly titleKey: string;
  /** A title shown as it is instead of `titleKey` (a plugin's command names itself). */
  readonly title?: string;
  /** The icon by meaning (`command-icons.ts`): on a bar alone, in a menu before the title. */
  readonly icon?: CommandIcon;
  /** A plugin's own icon, sanitised SVG markup (ADR-0026); drawn instead of `icon`. */
  readonly iconSvg?: string;
  /** The command comes from a plugin: its icon carries the plugin badge. */
  readonly fromPlugin?: boolean;
  /**
   * Titles and icons by state (ADR-0025): the first variant whose when clause holds replaces the
   * title and icon (`commandLook`); the id, keys and behaviour stay.
   */
  readonly variants?: readonly CommandVariant[];
  /**
   * The group whose submenu lists it in menus (a plugin's command, assigned by a module); flat
   * lists of every command show "Group › Title".
   */
  readonly group?: CommandGroup;
  /**
   * Its group on the keyboard shortcuts page; absent: the group of its id's namespace
   * (`shortcutGroup`). A feature module's command declares it, the core has no module namespaces.
   */
  readonly shortcutGroup?: ShortcutGroup;
  /** Whether the command can run in this context (disabled menu items, ignored shortcuts). */
  readonly isEnabled?: (context: Context) => boolean;
  /**
   * Something behind the command waits for the user (brief 11.11: plugin changes before a
   * restart): the i18next key of what, drawn as a dot on its menu item; `undefined` when nothing.
   */
  readonly attention?: (context: Context) => string | undefined;
  readonly run: (context: Context) => void | Promise<void>;
}

/**
 * The title a command shows when no state is known (lists of every command): its own `title`,
 * else its `titleKey` translated. Where the state is known, use `commandLook` with a lookup.
 */
export function commandTitle(
  translate: (key: string) => string,
  command: Pick<Command<never>, "titleKey" | "title"> | undefined,
  fallback: string,
): string {
  return lookTitle(translate, commandLook(command, fallback));
}

export type CommandOutcome =
  | { readonly status: "ran" }
  | { readonly status: "unknown"; readonly id: string }
  | { readonly status: "disabled"; readonly id: string }
  | { readonly status: "failed"; readonly id: string; readonly error: unknown };

export class CommandRegistry<Context> {
  readonly #commands = new Map<string, Command<Context>>();

  /** Registers a command; returns a function that unregisters it. Duplicate ids are a bug. */
  register(command: Command<Context>): () => void {
    if (this.#commands.has(command.id)) {
      throw new Error(`Command '${command.id}' is already registered`);
    }
    this.#commands.set(command.id, command);
    return () => {
      if (this.#commands.get(command.id) === command) {
        this.#commands.delete(command.id);
      }
    };
  }

  get(id: string): Command<Context> | undefined {
    return this.#commands.get(id);
  }

  /** Every registered command by id, enabled or not (the keyboard shortcuts page). */
  all(): readonly Command<Context>[] {
    return [...this.#commands.values()].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  /** Commands available in this context, by id (the palette sorts by translated title). */
  available(context: Context): readonly Command<Context>[] {
    return [...this.#commands.values()]
      .filter((command) => command.isEnabled?.(context) ?? true)
      .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  /** Whether `id` is registered and enabled in this context (menus, the function-key bar). */
  isEnabled(id: string, context: Context): boolean {
    const command = this.#commands.get(id);
    return command !== undefined && (command.isEnabled?.(context) ?? true);
  }

  /** Runs a command. Never throws: a failing command is reported as an outcome. */
  async execute(id: string, context: Context): Promise<CommandOutcome> {
    const command = this.#commands.get(id);
    if (command === undefined) {
      return { status: "unknown", id };
    }
    if (!(command.isEnabled?.(context) ?? true)) {
      return { status: "disabled", id };
    }
    try {
      await command.run(context);
      return { status: "ran" };
    } catch (error) {
      return { status: "failed", id, error };
    }
  }
}
