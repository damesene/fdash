import { StatusBand, UiRoot } from "@fdash-app/ui-kit";
import {
  activeTab,
  CommandRegistry,
  DEFAULT_INPUT,
  DETACHED_WINDOW_COMMANDS,
  type DetachedNotice,
  type DetachedTabWindow,
  type DetachedWindowContext,
  type DeviceSettingsStore,
  HIDDEN_FRAMES,
  keymapOf,
  type Platform,
  tabForWindow,
  viewerById,
} from "@fdash-app/web-core";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { useCoreClient } from "../features/core-client-context.tsx";
import { FrameDesk } from "../features/frames/frame-desk.ts";
import { FrameDeskProvider } from "../features/frames/frame-desk-context.ts";
import { FrameLayer } from "../features/frames/frame-layer.tsx";
import { useCoreEvents } from "../features/jobs/use-jobs.ts";
import { useKeyboard } from "../features/keyboard/use-keyboard.ts";
import { useKeymap } from "../features/keyboard/use-keymap.ts";
import { useLayout } from "../features/layout/use-layout.ts";
import { useMountsInUse } from "../features/mounts/use-mounts-in-use.ts";
import { usePluginList } from "../features/plugins/use-plugin-list.ts";
import { useRememberedTheme } from "../features/settings/use-remembered-theme.ts";
import { DEFAULT_SETTINGS, useSettings } from "../features/settings/use-settings.ts";
import { useStatusMessages } from "../features/shell/use-status-messages.ts";
import { useTabPages } from "../features/viewers/use-tab-pages.ts";
import { ViewersProvider, type ViewersView } from "../features/viewers/viewers-context.ts";
import { DETACHED_NOTICES } from "../features/windows/detached-notices.ts";
import { useWorkspace, type WorkspaceStore } from "../features/workspace/workspace-store.ts";
import { contentOf } from "../tab-kinds/tab-contents.ts";
import { statusLineMessages } from "./layouts/status-line-slot.tsx";
import { useDocumentTitle } from "./use-document-title.ts";

export interface DetachedShellProps {
  /** The way to the app's window, which owns the tab. */
  readonly owner: DetachedTabWindow;
  /** A workspace with the one tab. */
  readonly store: WorkspaceStore;
  readonly notice: { readonly notice: DetachedNotice } | null;
  readonly platform: Platform;
  readonly deviceSettings: DeviceSettingsStore;
}

/** The user's keys hold also for commands this window does not have: a kind of tab asks for some (`keymapOf`). */
const EVERY_COMMAND = { get: () => true };

/**
 * One tab over a whole window: what its kind draws there, its page, and a line for messages. No panels,
 * menus, dialogs or jobs; what needs them needs the tab attached back.
 */
export function DetachedShell({ owner, store, notice, platform, deviceSettings }: DetachedShellProps) {
  const { t } = useTranslation();
  const workspace = useWorkspace(store);
  const tab = activeTab(workspace);
  const shape = useLayout(deviceSettings, platform);
  const stored = useSettings().data?.settings;
  const settings = stored ?? DEFAULT_SETTINGS;
  useRememberedTheme(platform, stored);
  const plugins = usePluginList().data;
  const status = useStatusMessages(platform.now);
  const { post, dismiss } = status;
  const [desk] = useState(() => new FrameDesk());
  useCoreEvents();
  useMountsInUse(store, useCoreClient());
  useDocumentTitle(platform, workspace, []);
  useEffect(() => {
    owner.shown();
    return store.subscribe(() => owner.changed(tabForWindow(activeTab(store.getState()))));
  }, [owner, store]);
  useEffect(() => {
    if (notice !== null) post(t(DETACHED_NOTICES[notice.notice]), "error");
  }, [notice, post, t]);

  const registry = useMemo(() => {
    const commands = new CommandRegistry<DetachedWindowContext>();
    for (const command of DETACHED_WINDOW_COMMANDS) commands.register(command);
    return commands;
  }, []);
  const isEnabled = useCallback((id: string) => registry.get(id) !== undefined, [registry]);
  const run = useCallback(
    (id: string) =>
      void registry.execute(id, {
        attach: () => owner.attach(tabForWindow(activeTab(store.getState()))),
        close: () => owner.close(),
      }),
    [registry, owner, store],
  );
  const everyKey = useKeymap(settings.keymap, EVERY_COMMAND);
  const keymap = useMemo(() => keymapOf(everyKey, isEnabled), [everyKey, isEnabled]);
  useKeyboard({ platform, keymap, run, isEnabled, workspace, onType: () => undefined });
  // Only a window for a mouse gets here; a viewer that needs one stays when the pointer changes.
  const viewerOf = useCallback((id: string) => viewerById(plugins ?? [], id, DEFAULT_INPUT), [plugins]);
  const view: ViewersView = {
    loaded: plugins !== undefined,
    viewerOf,
    // A plugin's page has no window of its own.
    pageOf: () => undefined,
    run: (_tabId, id) => run(id),
    commandOn: (_tabId, id) => registry.get(id),
  };
  const pages = useTabPages({
    store,
    workspace,
    shown: [tab],
    keymap,
    viewers: view,
    commandOn: view.commandOn,
    runOnTab: view.run,
    shell: null,
    onNotice: post,
  });
  const { Window } = contentOf(tab);
  return (
    <UiRoot
      ref={shape.measure}
      input={shape.input}
      theme={settings.theme}
      density={shape.deviceSettings.density}
      className="overscroll-none"
    >
      <FrameDeskProvider value={desk}>
        <ViewersProvider value={view}>
          {Window === null ? null : <Window tab={tab} />}
          <FrameLayer
            desk={desk}
            pages={pages}
            limits={HIDDEN_FRAMES[shape.input]}
            platform={platform}
            themeKey={settings.theme}
          />
          <StatusBand
            messages={statusLineMessages(
              t,
              { message: status.message([]), run: dismiss },
              { replacesCount: false, dismiss: true },
            )}
            className="fixed inset-x-0 bottom-0 z-50"
          />
        </ViewersProvider>
      </FrameDeskProvider>
    </UiRoot>
  );
}
