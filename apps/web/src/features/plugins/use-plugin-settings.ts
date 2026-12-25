import type { PluginDto, PluginSettingsResponseDto } from "@fdash-app/contracts";
import { type FormDraft, formAnswer, formDraft, formFields } from "@fdash-app/web-core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { useCallback, useMemo, useState } from "react";
import { callValue } from "../core-call.ts";
import { useCoreClient } from "../core-client-context.tsx";
import { errorText } from "../errors/error-text.ts";
import type { PostMessage } from "../shell/use-status-messages.ts";
import { problemTexts, refusedFields } from "./form-items.ts";

/** The settings of a plugin as the core answers them, once something has read them. */
export const pluginSettingsKey = (pluginId: string) => ["plugins", pluginId, "settings"] as const;

/**
 * A plugin's settings page (brief 8.8, M5-3): the settings as the core answers them (secrets only
 * as set or not), what the owner typed, and Save, which sends only what changed, based on the
 * revision shown (ADR-0019). A refused value is shown at its field; settings changed meanwhile are
 * loaded again and the owner saves again.
 */
export function usePluginSettings(plugin: PluginDto, t: TFunction, notify: PostMessage, onSaved: () => void) {
  const client = useCoreClient();
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: pluginSettingsKey(plugin.id),
    queryFn: () => callValue(client.getPluginSettings({ params: { id: plugin.id } })),
  });
  const loaded = query.data;
  const initial = useMemo(() => (loaded === undefined ? {} : startDraft(loaded)), [loaded]);
  const [edits, setEdits] = useState<FormDraft>({});
  const [problems, setProblems] = useState<Readonly<Record<string, string>>>({});
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const draft = useMemo(() => ({ ...initial, ...edits }), [initial, edits]);

  const save = useCallback(async () => {
    if (loaded === undefined) return;
    const answer = formAnswer(loaded.schema, draft, "settings", initial);
    setProblems(problemTexts(t, answer.problems));
    setError(null);
    if (Object.keys(answer.problems).length > 0) return;
    setSaving(true);
    const saved = await client.updatePluginSettings({
      params: { id: plugin.id },
      body: { values: answer.values },
      revision: loaded.revision,
    });
    setSaving(false);
    if (saved.ok) {
      queryClient.setQueryData(pluginSettingsKey(plugin.id), saved.value);
      setEdits({});
      notify(t("pluginSettings.saved", { name: plugin.name }));
      onSaved();
      return;
    }
    const refused = refusedFields(saved.error);
    if (refused !== undefined) return setProblems(refused);
    if (saved.error.kind === "api" && saved.error.code === "CONFLICT") {
      await queryClient.invalidateQueries({ queryKey: pluginSettingsKey(plugin.id) });
      return setError(t("pluginSettings.changedElsewhere"));
    }
    setError(t("pluginSettings.failed", { message: errorText(t, saved.error) }));
  }, [client, queryClient, plugin, loaded, draft, initial, t, notify, onSaved]);

  return {
    loading: query.isPending,
    loadError: query.error,
    fields: useMemo(() => (loaded === undefined ? [] : formFields(loaded.schema, loaded.secrets)), [loaded]),
    draft,
    problems,
    error,
    saving,
    change: useCallback((id: string, value: FormDraft[string]) => {
      setEdits((current) => ({ ...current, [id]: value }));
    }, []),
    save,
  };
}

function startDraft(settings: PluginSettingsResponseDto): FormDraft {
  return formDraft(settings.schema, settings.values);
}
