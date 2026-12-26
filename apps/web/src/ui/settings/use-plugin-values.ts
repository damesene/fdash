import type { FormValueDto, PluginDto, PluginSettingsResponseDto } from "@fdash-app/contracts";
import {
  type CoreClient,
  type PluginKeyRow,
  type PluginRows,
  type PluginSettingRow,
  pluginRows,
  pluginSettingChange,
  type SettingsTarget,
  type SettingValue,
} from "@fdash-app/web-core";
import { notifyManager, type QueryClient, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useCoreClient } from "../../features/core-client-context.tsx";
import { errorText } from "../../features/errors/error-text.ts";
import { newestAnswer } from "../../features/newest-answer.ts";
import { problemTexts, refusedFields } from "../../features/plugins/form-items.ts";
import { pluginSettingsQuery } from "../../features/plugins/plugin-settings-query.ts";
import { type SettingsScope, savingId } from "./scope.ts";
import { settingText } from "./setting-item.tsx";
import type { SaveProblem, SaveResult, SettingsSaver, SettingToSave } from "./use-settings-saver.ts";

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
  const known = await queries.ensureQueryData(query);
  const newest = newestAnswer<PluginSettingsResponseDto>(queries, query.queryKey);
  const first = await send(known);
  const again = !first.ok && first.error.kind === "api" && first.error.code === "CONFLICT";
  const result = again ? await send(await queries.fetchQuery({ ...query, staleTime: 0 })) : first;
  if (result.ok) queries.setQueryData(query.queryKey, newest(result.value));
  return result;
}

export interface PluginValues {
  /** `undefined` while they are read. */
  readonly rows: PluginRows | undefined;
  readonly error: Error | null;
  /** Saves one setting, `onStored` once the core has it; `false` when there is nothing to save. */
  readonly change: (row: PluginSettingRow, value: SettingValue, onStored?: () => void) => boolean;
  /** Puts it back: to the default, or for the phone to the value of Everywhere. */
  readonly reset: (row: PluginSettingRow) => void;
  readonly problemOf: (row: PluginSettingRow) => SaveProblem | undefined;
  /** Stores a key, or removes it with `null`; `done` once it is stored. */
  readonly setKey: (row: PluginKeyRow, value: string | null, done?: () => void) => void;
  readonly keyProblemOf: (row: PluginKeyRow) => SaveProblem | undefined;
}

/** A plugin's keys and settings, each saved on its own; a choice shows at once, before the core has answered. */
export function usePluginValues(
  { id: pluginId, name }: Pick<PluginDto, "id" | "name">,
  scope: SettingsScope,
  saver: SettingsSaver,
): PluginValues {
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

  // A key is the same on every device (ADR-0053), whichever values are shown.
  const keyId = (id: string) => savingId({ target: "everywhere" }, id);
  const place = { category: "plugins", plugin: pluginId, hasRow: true } as const;
  const settingOf = (row: PluginSettingRow, value?: SettingValue): SettingToSave => ({
    id: savingId({ target }, row.id),
    place: { ...place, target, name: `${name}: ${settingText(t, row.label)}` },
    ...(value === undefined ? {} : { value }),
  });

  const send = (
    setting: SettingToSave,
    field: string,
    to: SettingsTarget,
    valuesFor: (now: PluginSettingsResponseDto) => FieldValues,
    done?: () => void,
  ) => {
    const { id } = setting;
    saver.run(setting, () => {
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
          // After the answer has been shown, which the query cache tells in the same way.
          if (done !== undefined) notifyManager.schedule(done);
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
  };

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
    keyProblemOf: ({ id }) => saver.problemOf(keyId(id)),
    setKey: ({ id, field, label }, value, done) =>
      send(
        { id: keyId(id), place: { ...place, name: `${name}: ${label}` } },
        ...([field, "everywhere", () => ({ [field]: value }), done] as const),
      ),
    reset: (row) => send(settingOf(row), row.field, target, () => ({ [row.field]: null })),
    change: (row, value, onStored) => {
      const { field, control } = row;
      if (stored === undefined || value === null || (typeof value === "object" && "rootId" in value)) {
        return false;
      }
      const setting = settingOf(row, value);
      const { id } = setting;
      const now = pluginSettingChange(stored, target, field, value);
      if (!now.ok) {
        saver.refuse(setting, problemTexts(t, { [field]: now.problem })[field] ?? "");
        return true;
      }
      if (Object.keys(now.values).length === 0 && (waiting.current.get(id) ?? 0) === 0) {
        saver.settle(id);
        return false;
      }
      const valuesFor = (latest: PluginSettingsResponseDto) => {
        const change = pluginSettingChange(latest, target, field, value);
        return change.ok ? change.values : {};
      };
      send(setting, field, target, valuesFor, onStored);
      // What is typed stays in its field; a choice has no such place of its own.
      if (control.kind === "text" || control.kind === "number" || control.kind === "lines") return true;
      setChosen((all) => ({ ...all, [id]: value }));
      const forget = () =>
        setChosen((all) => {
          if (all[id] !== value) return all;
          const { [id]: _, ...others } = all;
          return others;
        });
      void last.current.then(() => notifyManager.schedule(forget));
      return true;
    },
  };
}
