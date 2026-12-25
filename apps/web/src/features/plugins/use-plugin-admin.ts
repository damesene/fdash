import type { PluginDto, StagedPluginDto } from "@fdash-app/contracts";
import type { ClientResult, CoreClientError, UploadFile } from "@fdash-app/web-core";
import { useQueryClient } from "@tanstack/react-query";
import type { TFunction } from "i18next";
import { useCallback, useState } from "react";
import { useCoreClient } from "../core-client-context.tsx";
import { errorText } from "../errors/error-text.ts";
import type { PostMessage } from "../shell/use-status-messages.ts";
import { restartQueryKey } from "../system/restart-keys.ts";
import { pluginsQueryKey } from "./plugin-keys.ts";
import { usePluginList } from "./use-plugin-list.ts";

const NO_PLUGINS: readonly PluginDto[] = [];

/**
 * The plugins page's data and actions (brief 8.4, 11.11): the list, enabling and disabling at
 * once, and installs, upgrades and removals staged for the next restart. Installing is two steps:
 * the chosen package is uploaded and checked (`staged` then holds what it asks for), and only the
 * owner's confirmation stages it. A second package waits until the first is decided, so the one on the screen never
 * changes under the pointer. A failure is shown on the page (`error`).
 */
export function usePluginAdmin(t: TFunction, notify: PostMessage) {
  const client = useCoreClient();
  const queryClient = useQueryClient();
  const query = usePluginList();
  const [waiting, setWaiting] = useState<readonly StagedPluginDto[]>([]);
  const ask = useCallback((checked: StagedPluginDto) => setWaiting((others) => [...others, checked]), []);
  const decided = (token: string) => setWaiting((all) => all.filter((one) => one.token !== token));
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const failed = useCallback(
    (cause: CoreClientError) => setError(t("plugins.adminFailed", { message: errorText(t, cause) })),
    [t],
  );
  /** Runs a change; the list and the restart state follow (the event also reloads them). */
  const change = useCallback(
    async <T>(call: Promise<ClientResult<T>>, done?: (value: T) => void) => {
      setError(null);
      const result = await call;
      if (!result.ok) return failed(result.error);
      done?.(result.value);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: pluginsQueryKey }),
        queryClient.invalidateQueries({ queryKey: restartQueryKey }),
      ]);
    },
    [queryClient, failed],
  );

  return {
    plugins: query.data ?? NO_PLUGINS,
    loading: query.isPending,
    error,
    staged: waiting[0] ?? null,
    uploading,
    enable: (id: string) => void change(client.enablePlugin({ params: { id } })),
    disable: (id: string) => void change(client.disablePlugin({ params: { id } })),
    remove: (plugin: PluginDto, deleteData: boolean) =>
      void change(
        client.removePlugin({
          params: { id: plugin.id },
          query: { deleteData: deleteData ? "true" : "false" },
        }),
        () => notify(t("plugins.removal.staged", { name: plugin.name })),
      ),
    cancelChange: (id: string) => void change(client.cancelPluginChange({ params: { id } })),
    /** Uploads the chosen package; `staged` then asks for the confirmation. */
    upload: async (file: UploadFile) => {
      setError(null);
      setUploading(true);
      const result = await client.installPlugin(file);
      setUploading(false);
      if (result.ok) ask(result.value);
      else failed(result.error);
    },
    /** Asks to confirm a package that was staged in another way than `upload` (a module downloaded it). */
    ask,
    /** Installs this package, the one the owner was shown; `keepData` keeps the data of the same plugin from another source. */
    confirm: (confirmed: StagedPluginDto, keepData: boolean) => {
      decided(confirmed.token);
      const query = keepData ? { query: { keepData: "true" as const } } : {};
      void change(client.confirmPluginInstall({ params: { token: confirmed.token }, ...query }), () =>
        notify(t("plugins.install.staged", { name: confirmed.plugin.name })),
      );
    },
    /** Drops the package unconfirmed (the core discards it when it expires). */
    dismiss: (refused: StagedPluginDto) => decided(refused.token),
  };
}
