import type { FormValuesDto, PluginCommandResultDto } from "@fdash-app/contracts";
import { type CoreClientError, type FormDraft, formAnswer, formDraft, formFields } from "@fdash-app/web-core";
import type { TFunction } from "i18next";
import { useCallback, useMemo, useState } from "react";
import { useCoreClient } from "../core-client-context.tsx";
import { problemTexts, refusedFields } from "./form-items.ts";

/** A form a plugin command opened, with the plugin it belongs to. */
export interface OpenPluginForm {
  readonly pluginId: string;
  readonly form: Extract<PluginCommandResultDto, { type: "form" }>["form"];
  /** A page ran the command: what the user types may be meant for something else, here and in what follows. */
  readonly unasked: boolean;
}

export interface PluginFormHandlers {
  /** What the command the answer ran led to (another form, a plan, a message...). */
  readonly onOutcome: (pluginId: string, result: PluginCommandResultDto) => void;
  readonly onFailed: (error: CoreClientError) => void;
  readonly onClose: () => void;
}

/**
 * A plugin form while it is shown (brief 8.6): what the user typed, the problems found before
 * sending and those the core found (the form stays open for them), OK sending the answer and
 * Cancel closing the form in the core too.
 */
export function usePluginForm(shown: OpenPluginForm, t: TFunction, handlers: PluginFormHandlers) {
  const client = useCoreClient();
  const { pluginId, form } = shown;
  const [draft, setDraft] = useState<FormDraft>(() => formDraft(form.schema, form.values));
  const [problems, setProblems] = useState<Readonly<Record<string, string>>>({});
  const [sending, setSending] = useState(false);

  const submit = useCallback(async () => {
    const answer = formAnswer(form.schema, draft, "form");
    setProblems(problemTexts(t, answer.problems));
    if (Object.keys(answer.problems).length > 0) return;
    const values: Record<string, FormValuesDto[string]> = {};
    for (const [key, value] of Object.entries(answer.values)) if (value !== null) values[key] = value;
    setSending(true);
    const result = await client.submitPluginForm({
      params: { id: pluginId, formId: form.id },
      body: { values },
    });
    setSending(false);
    if (result.ok) return handlers.onOutcome(pluginId, result.value);
    const refused = refusedFields(result.error);
    if (refused !== undefined) return setProblems(refused);
    handlers.onFailed(result.error);
    handlers.onClose();
  }, [client, pluginId, form, draft, t, handlers]);

  const cancel = useCallback(() => {
    void client.cancelPluginForm({ params: { id: pluginId, formId: form.id } });
    handlers.onClose();
  }, [client, pluginId, form.id, handlers]);

  return {
    fields: useMemo(() => formFields(form.schema), [form.schema]),
    draft,
    problems,
    sending,
    change: useCallback((id: string, value: FormDraft[string]) => {
      setDraft((current) => ({ ...current, [id]: value }));
    }, []),
    submit,
    cancel,
  };
}
