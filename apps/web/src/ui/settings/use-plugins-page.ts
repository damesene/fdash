import type { PluginDto, RestartStateDto } from "@fdash-app/contracts";
import { orderedPlugins, type UploadFile } from "@fdash-app/web-core";
import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { errorText } from "../../features/errors/error-text.ts";
import { usePluginAdmin } from "../../features/plugins/use-plugin-admin.ts";
import type { PostMessage } from "../../features/shell/use-status-messages.ts";
import { useRestartActions, useRestartState } from "../../features/system/use-restart.ts";
import type { PluginOffers } from "../../modules/index.ts";

const NO_OFFERS: PluginOffers = { asOf: "", updates: [], tabCounts: {}, sources: {} };

/** The plugins page's state, kept by the window, so a tab, a question and the order outlive a look at another page. */
export interface PluginsPageState {
  readonly admin: ReturnType<typeof usePluginAdmin>;
  /** The plugins in the order of the list: it does not move while the window is open and nothing new was learned. */
  readonly plugins: readonly PluginDto[];
  readonly offers: PluginOffers;
  readonly onOffers: (offers: PluginOffers) => void;
  readonly restart: RestartStateDto | undefined;
  readonly restartActions: ReturnType<typeof useRestartActions>;
  /** Why the last change of a plugin failed. */
  readonly error: string | null;
  readonly install: () => void;
  /** The plugin whose removal is being asked about. */
  readonly removing: PluginDto | null;
  readonly askRemoval: (plugin: PluginDto | null) => void;
  /** The tab shown; the installed plugins at first. */
  readonly tab: string;
  readonly showTab: (id: string) => void;
}

export const INSTALLED_TAB = "installed";

export function usePluginsPage(
  pickFiles: () => Promise<readonly UploadFile[]>,
  notify: PostMessage,
): PluginsPageState {
  const { t } = useTranslation();
  const admin = usePluginAdmin(t, notify);
  const restart = useRestartState().data;
  const [error, setError] = useState<string | null>(null);
  const restartActions = useRestartActions((cause) =>
    setError(t("plugins.adminFailed", { message: errorText(t, cause) })),
  );
  const [removing, askRemoval] = useState<PluginDto | null>(null);
  const [tab, showTab] = useState(INSTALLED_TAB);
  const [offers, setOffers] = useState(NO_OFFERS);
  // Taken once for each time something was learned: an update that then waits for the restart keeps its place.
  const [first, setFirst] = useState<Pick<PluginOffers, "asOf" | "updates">>(NO_OFFERS);
  const onOffers = useCallback((known: PluginOffers) => {
    setOffers(known);
    setFirst((taken) => (taken.asOf === known.asOf ? taken : known));
  }, []);
  return {
    admin,
    plugins: useMemo(() => orderedPlugins(admin.plugins, first.updates), [admin.plugins, first]),
    offers,
    onOffers,
    restart,
    restartActions,
    error: admin.error ?? error,
    install: () =>
      void pickFiles().then(([file]) => {
        if (file !== undefined) void admin.upload(file);
      }),
    removing,
    askRemoval,
    tab,
    showTab,
  };
}
