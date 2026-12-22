import {
  checkFormValues,
  type DomainError,
  domainError,
  err,
  type FormSchema,
  type FormValues,
  ok,
  type Result,
  type UserIdentity,
} from "@fdash-app/domain";
import type { PendingForms } from "../plugins/pending-forms.ts";
import type { PluginCommandContext, PluginFormRequest, PluginView } from "../plugins.ts";
import type { AccessPolicy } from "../ports/access-policy.ts";

/** A plugin form as the client shows it: no `submitCommand`, no plugin context. */
export interface PluginFormView {
  readonly id: string;
  readonly title: string;
  readonly schema: FormSchema;
  readonly values: FormValues;
}

/**
 * Keeps the form a plugin command opened (brief 8.6) for its answer. The form's command must be
 * one the plugin declares, and its initial values must fit the schema; otherwise the plugin is at
 * fault (`PLUGIN_ERROR`).
 */
export function openPluginForm(
  forms: PendingForms,
  identity: UserIdentity,
  plugin: PluginView,
  request: PluginFormRequest,
  invokedAt: PluginCommandContext,
): Result<PluginFormView, DomainError> {
  if (!plugin.commands.some((command) => command.id === request.submitCommand)) {
    return err(
      domainError(
        "PLUGIN_ERROR",
        `Plugin '${plugin.id}' opened a form for an undeclared command '${request.submitCommand}'`,
        { pluginId: plugin.id },
      ),
    );
  }
  const initial = checkFormValues(request.schema, request.initialValues ?? {}, { partial: true });
  if (!initial.ok) {
    return err(
      domainError("PLUGIN_ERROR", `Plugin '${plugin.id}' opened a form with invalid values`, {
        pluginId: plugin.id,
        problems: initial.error.details?.problems,
      }),
    );
  }
  const form = forms.open({
    ownerId: identity.id,
    pluginId: plugin.id,
    title: request.title,
    schema: request.schema,
    values: initial.value,
    submitCommand: request.submitCommand,
    ...(request.context === undefined ? {} : { context: request.context }),
    invokedAt: {
      selection: invokedAt.selection,
      layout: invokedAt.layout,
      pointer: invokedAt.pointer,
      ...(invokedAt.cwd === undefined ? {} : { cwd: invokedAt.cwd }),
    },
  });
  return ok({ id: form.id, title: form.title, schema: form.schema, values: form.values });
}

/** Runs a plugin command (`InvokePluginCommand`). */
interface CommandInvoker<T> {
  execute(
    identity: UserIdentity,
    pluginId: string,
    commandId: string,
    context: PluginCommandContext,
  ): Promise<Result<T, DomainError>>;
}

export interface PluginFormDeps<T> {
  readonly access: AccessPolicy;
  readonly forms: PendingForms;
  readonly commands: CommandInvoker<T>;
}

/**
 * Answers a plugin form (brief 8.6, `POST /plugins/:id/forms/:formId`): the values are checked
 * against the form's schema (`VALIDATION_ERROR` with the problems, the form keeps waiting), then
 * the plugin's chosen command runs where the form was opened, with the values and the plugin's
 * context. Its outcome is that of the command (another form, a plan, a message...).
 */
export class SubmitPluginForm<T> {
  readonly #deps: PluginFormDeps<T>;

  constructor(deps: PluginFormDeps<T>) {
    this.#deps = deps;
  }

  async execute(
    identity: UserIdentity,
    pluginId: string,
    formId: string,
    values: unknown,
  ): Promise<Result<T, DomainError>> {
    const allowed = await this.#deps.access.check(identity, "control", { kind: "plugin", pluginId });
    if (!allowed.ok) return allowed;
    const form = this.#deps.forms.get(identity.id, pluginId, formId);
    if (form === undefined) return err(domainError("NOT_FOUND", "The form is no longer open", { formId }));
    const checked = checkFormValues(form.schema, values);
    if (!checked.ok) return checked;
    this.#deps.forms.close(formId);
    return this.#deps.commands.execute(identity, pluginId, form.submitCommand, {
      ...form.invokedAt,
      formValues: checked.value,
      ...(form.context === undefined ? {} : { formContext: form.context }),
    });
  }
}

/** Closes a plugin form unanswered (`DELETE /plugins/:id/forms/:formId`); closing twice is fine. */
export class CancelPluginForm {
  readonly #deps: Pick<PluginFormDeps<unknown>, "access" | "forms">;

  constructor(deps: Pick<PluginFormDeps<unknown>, "access" | "forms">) {
    this.#deps = deps;
  }

  async execute(
    identity: UserIdentity,
    pluginId: string,
    formId: string,
  ): Promise<Result<null, DomainError>> {
    const allowed = await this.#deps.access.check(identity, "control", { kind: "plugin", pluginId });
    if (!allowed.ok) return allowed;
    if (this.#deps.forms.get(identity.id, pluginId, formId) !== undefined) this.#deps.forms.close(formId);
    return ok(null);
  }
}
