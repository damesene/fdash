/**
 * User actions are commands with ids (architecture principle 7). Keyboard shortcuts, menus, the
 * command palette and toolbar buttons all resolve to a command id and run it through the registry;
 * React components never implement actions themselves.
 */

export interface Command<Context> {
  /** Stable, namespaced id, e.g. `panel.focusOther` or `plugin.<pluginId>.<name>`. */
  readonly id: string;
  readonly title: string;
  /** Whether the command can run in this context (disabled menu items, ignored shortcuts). */
  readonly isEnabled?: (context: Context) => boolean;
  readonly run: (context: Context) => void | Promise<void>;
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

  /** Commands available in this context, sorted by title (for the command palette). */
  available(context: Context): readonly Command<Context>[] {
    return [...this.#commands.values()]
      .filter((command) => command.isEnabled?.(context) ?? true)
      .sort((a, b) => a.title.localeCompare(b.title));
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
