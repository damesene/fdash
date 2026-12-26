import type { FormValueDto, PluginSettingsResponseDto } from "@fdash-app/contracts";
import {
  type CoreClient,
  type PluginRows,
  type PluginSettingRow,
  pluginRows,
  pluginSettingChange,
  type SettingValue,
} from "@fdash-app/web-core";
import { type QueryClient, queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { callValue } from "../../features/core-call.ts";
import { useCoreClient } from "../../features/core-client-context.tsx";
import { errorText } from "../../features/errors/error-text.ts";
import { problemTexts, refusedFields } from "../../features/plugins/form-items.ts";
import { pluginSettingsKey } from "../../features/plugins/plugin-settings-query.ts";
import type { SaveResult, SettingsSaver } from "./use-settings-saver.ts";

type FieldValues = Readonly<Record<string, FormValueDto | null>>;

/** How the settings of a plugin are read; the search reads those of all plugins. */
export function pluginValuesQuery(client: CoreClient, pluginId: string) {
  return queryOptions({
    queryKey: pluginSettingsKey(pluginId),
    queryFn: () => callValue(client.getPluginSettings({ params: { id: pluginId } })),
  });
}

/** Sends the values based on the revision last read; when they changed meanwhile, once more on top of that. */
async function savePluginValues(
  client: CoreClient,
  queries: QueryClient,
  pluginId: string,
  valuesFor: (stored: PluginSettingsResponseDto) => FieldValues,
) {
  const send = async (stored: PluginSettingsResponseDto) => {
    const values = valuesFor(stored);
    if (Object.keys(values).length === 0) return { ok: true, value: stored } as const;
    return client.updatePluginSettings({
      params: { id: pluginId },
      body: { values },
      revision: stored.revision,
    });
  };
  const query = pluginValuesQuery(client, pluginId);
  const first = await send(await queries.ensureQueryData(query));
  const again = !first.ok && first.error.kind === "api" && first.error.code === "CONFLICT";
  const result = again ? await send(await queries.fetchQuery({ ...query, staleTime: 0 })) : first;
  if (result.ok) queries.setQueryData(query.queryKey, result.value);
  return result;
}

export interface PluginValues {
  /** `undefined` while they are read. */
  readonly rows: PluginRows | undefined;
  readonly error: Error | null;
  /** Saves one setting; `false` when there is nothing to save. */
  readonly change: (row: PluginSettingRow, value: SettingValue) => boolean;
  /** Stores a key, or removes it with `null`; `done` once it is stored. */
  readonly setKey: (id: string, field: string, value: string | null, done?: () => void) => void;
}

/** A plugin's keys and settings, each saved on its own; a choice shows at once, before the core has answered. */
export function usePluginValues(pluginId: string, saver: SettingsSaver): PluginValues {
  const { t } = useTranslation();
  const client = useCoreClient();
  const queries = useQueryClient();
  const query = useQuery(pluginValuesQuery(client, pluginId));
  const stored = query.data;
  const [chosen, setChosen] = useState<Readonly<Record<string, SettingValue>>>({});
  /** How many saves of a field are on their way; they go one after another. */
  const waiting = useRef(new Map<string, number>());
  const last = useRef<Promise<unknown>>(Promise.resolve());

  const send = (
    id: string,
    field: string,
    valuesFor: (now: PluginSettingsResponseDto) => FieldValues,
    done?: () => void,
  ) =>
    saver.run(id, () => {
      waiting.current.set(field, (waiting.current.get(field) ?? 0) + 1);
      const result = last.current.then(async (): Promise<SaveResult> => {
        const saved = await savePluginValues(client, queries, pluginId, valuesFor).catch(
          (error: Error) => error,
        );
        waiting.current.set(field, (waiting.current.get(field) ?? 1) - 1);
        if (saved instanceof Error) {
          return { text: t("pluginSettings.failed", { message: saved.message }), canRetry: true };
        }
        if (saved.ok) {
          done?.();
          return null;
        }
        const refused = refusedFields(saved.error)?.[field];
        if (refused !== undefined) return { text: refused, canRetry: false };
        const message = errorText(t, saved.error);
        return { text: t("pluginSettings.failed", { message }), canRetry: true };
      });
      last.current = result;
      return result;
    });

  const rows = useMemo(() => {
    if (stored === undefined) return undefined;
    const { keys, settings } = pluginRows(pluginId, stored);
    return { keys, settings: settings.map((row) => ({ ...row, value: chosen[row.field] ?? row.value })) };
  }, [pluginId, stored, chosen]);

  return {
    rows,
    error: query.error,
    setKey: (id, field, value, done) => send(id, field, () => ({ [field]: value }), done),
    change: ({ id, field, control }, value) => {
      if (stored === undefined || value === null || (typeof value === "object" && "rootId" in value)) {
        return false;
      }
      const now = pluginSettingChange(stored, field, value);
      if (!now.ok) {
        saver.refuse(id, problemTexts(t, { [field]: now.problem })[field] ?? "");
        return true;
      }
      if (Object.keys(now.values).length === 0 && (waiting.current.get(field) ?? 0) === 0) {
        saver.refuse(id, null);
        return false;
      }
      send(id, field, (latest) => {
        const change = pluginSettingChange(latest, field, value);
        return change.ok ? change.values : {};
      });
      // What is typed stays in its field; a choice has no such place of its own.
      if (control.kind === "text" || control.kind === "number" || control.kind === "lines") return true;
      setChosen((all) => ({ ...all, [field]: value }));
      void last.current.then(() =>
        setChosen((all) => {
          if (all[field] !== value) return all;
          const { [field]: _, ...others } = all;
          return others;
        }),
      );
      return true;
    },
  };
}
