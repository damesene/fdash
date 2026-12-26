import type { TabLuggage } from "@fdash-app/contracts";
import {
  type CoreClient,
  type DetachedNotice,
  DetachedTabWindow,
  type DeviceStateStore,
  NO_LUGGAGE,
  type Platform,
  type SettingsCopyStore,
  tabFromWindow,
  type WindowOwnerLink,
} from "@fdash-app/web-core";
import type { i18n } from "i18next";
import { useEffect, useState } from "react";
import { ListPlacesProvider } from "../features/panel/list-places-context.tsx";
import { WorkspaceStore } from "../features/workspace/workspace-store.ts";
import { DetachedNote } from "../ui/detached-note.tsx";
import { DetachedShell } from "../ui/detached-shell.tsx";
import { AppProviders } from "./app-providers.tsx";

export interface DetachedAppProps {
  readonly client: CoreClient;
  readonly platform: Platform;
  readonly deviceState: DeviceStateStore;
  /** Where this device keeps a copy of the user's settings. */
  readonly settingsCopy?: SettingsCopyStore;
  /** `undefined` for a window that no tab was given, as when its address was opened by hand. */
  readonly link: WindowOwnerLink | undefined;
  readonly i18n: i18n;
}

interface Shown {
  readonly owner: DetachedTabWindow;
  readonly store: WorkspaceStore;
  readonly luggage: TabLuggage;
}

/** The app in a window with one tab (ADR-0038): empty until the app's window sent the tab, or says that none comes. */
export function DetachedApp({ client, platform, deviceState, settingsCopy, link, i18n }: DetachedAppProps) {
  const [shown, setShown] = useState<Shown | null>(null);
  const [notice, setNotice] = useState<{ readonly notice: DetachedNotice } | null>(
    link === undefined ? { notice: "empty" } : null,
  );
  useEffect(() => {
    if (link === undefined) return undefined;
    const owner = new DetachedTabWindow({
      link,
      now: platform.now,
      later: (action, delayMs) => {
        const timer = setTimeout(action, delayMs);
        return () => clearTimeout(timer);
      },
      notice: (notice) => setNotice({ notice }),
      show: (tab, luggage) => {
        const kind = tabFromWindow(tab);
        // Of another version of fdash: the app's window keeps it, or takes it back as it is.
        if (kind === undefined) owner.attach(tab, NO_LUGGAGE);
        else {
          // The app's window was busy, and this one said already that no tab comes.
          setNotice(null);
          setShown({ owner, store: WorkspaceStore.withTab(kind), luggage });
        }
      },
    });
    return () => owner.dispose();
  }, [link, platform]);
  return (
    <AppProviders client={client} platform={platform} settingsCopy={settingsCopy} i18n={i18n}>
      {shown === null && notice !== null ? <DetachedNote notice={notice.notice} /> : null}
      {shown === null ? null : (
        <ListPlacesProvider>
          <DetachedShell {...shown} notice={notice} platform={platform} deviceState={deviceState} />
        </ListPlacesProvider>
      )}
    </AppProviders>
  );
}
