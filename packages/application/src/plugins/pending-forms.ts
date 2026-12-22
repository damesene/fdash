import type { FormSchema, FormValues, UserId } from "@fdash-app/domain";
import type { PluginCommandContext } from "../plugins.ts";
import type { Clock } from "../ports/clock.ts";
import type { IdGenerator } from "../ports/id-generator.ts";

/** A plugin form shown to a user and waiting for its answer (brief 8.6 `openForm`). */
export interface PendingForm {
  readonly id: string;
  readonly ownerId: UserId;
  readonly pluginId: string;
  readonly title: string;
  readonly schema: FormSchema;
  readonly values: FormValues;
  /** The plugin's command the answer goes to, with `context` as `formContext`. */
  readonly submitCommand: string;
  readonly context?: unknown;
  /** Where the command that opened the form ran: the answer runs `submitCommand` there too. */
  readonly invokedAt: PluginCommandContext;
  readonly expiresAt: number;
}

/** How long a form waits for its answer, and how many one user may have open. */
const FORM_TTL_MS = 30 * 60_000;
const MAX_FORMS_PER_OWNER = 20;

/**
 * The plugin forms waiting for an answer, in memory (a restart drops them; the user opens the form
 * again). The plugin's `context` and `submitCommand` stay here and never reach the browser, so an
 * answer can only run the command the plugin chose. Expired forms are dropped as new ones come;
 * past the cap the oldest of the owner's forms goes.
 */
export class PendingForms {
  readonly #forms = new Map<string, PendingForm>();
  readonly #clock: Clock;
  readonly #ids: IdGenerator;

  constructor(deps: { readonly clock: Clock; readonly ids: IdGenerator }) {
    this.#clock = deps.clock;
    this.#ids = deps.ids;
  }

  open(form: Omit<PendingForm, "id" | "expiresAt">): PendingForm {
    const now = this.#clock.now();
    for (const [id, pending] of this.#forms) if (pending.expiresAt <= now) this.#forms.delete(id);
    const own = [...this.#forms.values()].filter((pending) => pending.ownerId === form.ownerId);
    for (const pending of own.slice(0, Math.max(0, own.length - MAX_FORMS_PER_OWNER + 1))) {
      this.#forms.delete(pending.id);
    }
    const opened = { ...form, id: this.#ids.next(), expiresAt: now + FORM_TTL_MS };
    this.#forms.set(opened.id, opened);
    return opened;
  }

  /** The owner's form of this plugin, if it still waits. */
  get(ownerId: UserId, pluginId: string, formId: string): PendingForm | undefined {
    const form = this.#forms.get(formId);
    if (form === undefined || form.ownerId !== ownerId || form.pluginId !== pluginId) return undefined;
    if (form.expiresAt <= this.#clock.now()) {
      this.#forms.delete(formId);
      return undefined;
    }
    return form;
  }

  close(formId: string): void {
    this.#forms.delete(formId);
  }
}
