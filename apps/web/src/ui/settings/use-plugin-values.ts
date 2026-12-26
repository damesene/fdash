import type { FormValueDto, PluginSettingsResponseDto } from "@fdash-app/contracts";
import {
  type CoreClient,
  type PluginRows,
  type PluginSettingRow,
  pluginRows,
  pluginSettingChange,
  type SettingsTarget,
  type SettingValue,
} from "@fdash-app/web-core";
import { type QueryClient, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useCoreClient } from "../../features/core-client-context.tsx";
import { errorText } from "../../features/errors/error-text.ts";
import { problemTexts, refusedFields } from "../../features/plugins/form-items.ts";
import { pluginSettingsQuery } from "../../features/plugins/plugin-settings-query.ts";
import { type SettingsScope, savingId } from "./scope.ts";
import type { SaveProblem, SaveResult, SettingsSaver } from "./use-settings-saver.ts";

type FieldValues = Readonly<Record<string, FormValueDto | null>>;

/** Sends the values based on the revision last read; when they changed meanwhile, once more on top of that. */
async function savePluginValues(
  client: CoreClient,
  queries: QueryClient,
  pluginId: string,
  target: SettingsTarget,
  valuesFor: (stored: PluginSettingsResponseDto) => FieldValues,
) {
  const send = async (stored: PluginSettingsResponseDto) => {
    const values = valuesFor(stored);
    if (Object.keys(values).length === 0) return { ok: true, value: stored } as const;
    return client.updatePluginSettings({
      params: { id: pluginId },
      ...(target === "everywhere" ? {} : { query: { set: target } }),
      body: { values },
      revision: stored.revision,
    });
  };
  const query = pluginSettingsQuery(client, pluginId);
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
  /** Puts it back: to the default, or for the phone to the value of Everywhere. */
  readonly reset: (row: PluginSettingRow) => void;
  readonly problemOf: (row: { readonly id: string }) => SaveProblem | undefined;
  /** Stores a key, or removes it with `null`; `done` once it is stored. */
  readonly setKey: (id: string, field: string, value: string | null, done?: () => void) => void;
}

/** A plugin's keys and settings, each saved on its own; a choice shows at once, before the core has answered. */
export function usePluginValues(pluginId: string, scope: SettingsScope, saver: SettingsSaver): PluginValues {
  const { target } = scope;
  const { t } = useTranslation();
  const client = useCoreClient();
  const queries = useQueryClient();
  const query = useQuery(pluginSettingsQuery(client, pluginId));
  const stored = query.data;
  const [chosen, setChosen] = useState<Readonly<Record<string, SettingValue>>>({});
  /** How many saves of a setting are on their way; they go one after another. */
  const waiting = useRef(new Map<string, number>());
  const last = useRef<Promise<unknown>>(Promise.resolve());

  /** `id` is the setting in the values it belongs to. */
  const send = (
    id: string,
    field: string,
    to: SettingsTarget,
    valuesFor: (now: PluginSettingsResponseDto) => FieldValues,
    done?: () => void,
  ) =>
    saver.run(id, () => {
      waiting.current.set(id, (waiting.current.get(id) ?? 0) + 1);
      const result = last.current.then(async (): Promise<SaveResult> => {
        const saved = await savePluginValues(client, queries, pluginId, to, valuesFor).catch(
          (error: Error) => error,
        );
        waiting.current.set(id, (waiting.current.get(id) ?? 1) - 1);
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
    const { keys, settings } = pluginRows(pluginId, stored, target);
    return {
      keys,
      settings: settings.map((row) => {
        const value = chosen[savingId({ target }, row.id)];
        return value === undefined ? row : { ...row, standing: { ...row.standing, value } };
      }),
    };
  }, [pluginId, stored, target, chosen]);

  return {
    rows,
    error: query.error,
    problemOf: ({ id }) => saver.problemOf(savingId({ target }, id)),
    // A key is the same on every device (ADR-0053).
    setKey: (id, field, value, done) =>
      send(savingId({ target }, id), field, "everywhere", () => ({ [field]: value }), done),
    reset: ({ id, field }) => send(savingId({ target }, id), field, target, () => ({ [field]: null })),
    change: ({ id: row, field, control }, value) => {
      if (stored === undefined || value === null || (typeof value === "object" && "rootId" in value)) {
        return false;
      }
      const id = savingId({ target }, row);
      const now = pluginSettingChange(stored, target, field, value);
      if (!now.ok) {
        saver.refuse(id, problemTexts(t, { [field]: now.problem })[field] ?? "");
        return true;
      }
      if (Object.keys(now.values).length === 0 && (waiting.current.get(id) ?? 0) === 0) {
        saver.refuse(id, null);
        return false;
      }
      send(id, field, target, (latest) => {
        const change = pluginSettingChange(latest, target, field, value);
        return change.ok ? change.values : {};
      });
      // What is typed stays in its field; a choice has no such place of its own.
      if (control.kind === "text" || control.kind === "number" || control.kind === "lines") return true;
      setChosen((all) => ({ ...all, [id]: value }));
      void last.current.then(() =>
        setChosen((all) => {
          if (all[id] !== value) return all;
          const { [id]: _, ...others } = all;
          return others;
        }),
      );
      return true;
    },
  };
}
