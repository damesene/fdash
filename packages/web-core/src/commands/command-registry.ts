import type { CommandIcon } from "./command-icons.ts";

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
  /** Whether the command can run in this context (disabled menu items, ignored shortcuts). */
  readonly isEnabled?: (context: Context) => boolean;
  readonly run: (context: Context) => void | Promise<void>;
}

/** The title a command shows: its own `title`, else its `titleKey` translated. */
export function commandTitle(
  translate: (key: string) => string,
  command: Pick<Command<never>, "titleKey" | "title"> | undefined,
  fallback: string,
): string {
  if (command === undefined) return fallback;
  return command.title ?? translate(command.titleKey);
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
