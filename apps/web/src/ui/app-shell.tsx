import { Banner, UiRoot } from "@fdash-app/ui-kit";
import { type ShellInputs, useShell } from "../features/shell/use-shell.ts";
import { appMenuAttention, standingMessages } from "./app-shell-parts.ts";
import { pathRowEndWithHome } from "./go-home-button.tsx";
import { jobsModel } from "./job-items.ts";
import { JobQuestions } from "./job-questions.tsx";
import { LAYOUTS } from "./layouts/layouts.ts";
import { PluginDialogs } from "./plugin-dialogs.tsx";
import { RestartOverlay } from "./restart-overlay.tsx";
import { ShellDialogs } from "./shell-dialogs.tsx";

export interface AppShellProps extends ShellInputs {
  readonly reloadSuggested: boolean;
  readonly onReload: () => void;
}

/**
 * The app shell: the state and services every layout shares (hooks under `features/shell`), the
 * layout composition the layout policy decides (`LAYOUTS`: the dual layout of brief 11.6 or the
 * single layout of brief 11.7, each with its own header and bottom bar) and the dialogs. This is
 * the only component that knows which layout is shown; behaviour lives in web-core commands, and
 * switching layouts keeps the workspace model as it is.
 */
export function AppShell({
  store,
  navigation,
  platform,
  deviceSettings,
  dragEnvironment,
  reloadSuggested,
  onReload,
}: AppShellProps) {
  const shellState = useShell({ store, navigation, platform, deviceSettings, dragEnvironment });
  const { t, workspace, shape, layout, data, settingsQuery, settings, save, roots, jobs } = shellState;
  const { collator, signals, modules, views, tabDefaults, surface, corner, menus, questions } = shellState;
  const { setQuestions, hasDraft, formatters, actionBar, picker, notices, clipboard, dialogs } = shellState;
  const { files, inlineEditor, shell, registry, run, keymap, longPress, listEvents, hold, drag } = shellState;
  const { panels, commandContext, shownSelection } = shellState;
  const Composition = layout === undefined ? null : LAYOUTS[layout];

  return (
    <UiRoot
      ref={shape.measure}
      input={shape.input}
      theme={settings.theme}
      density={shape.deviceSettings.density}
      className="flex flex-col overscroll-none *:shrink-0"
    >
      {Composition === null ? null : (
        <Composition
          header={{
            menuOpen: menus.menu?.kind === "app",
            openMenu: (anchor) => menus.setMenu({ kind: "app", anchor }),
            attention: appMenuAttention(t, registry, commandContext, hasDraft, actionBar),
          }}
          frame={{
            top: reloadSuggested ? (
              <Banner message={t("app.reloadMessage")} actionLabel={t("app.reload")} onAction={onReload} />
            ) : null,
            drag,
            hold,
            rowDecorations: (props) => modules.rowDecorators({ ...props, device: shape.deviceSettings }),
            inlineEditor,
          }}
          status={{
            message: notices.status.message(standingMessages(t, data.connected, settingsQuery, keymap)),
            run,
          }}
          jobs={{
            ...jobsModel(
              t,
              corner,
              jobs,
              run,
              (commandId, jobId) => registry.isEnabled(commandId, { ...commandContext, targetJobId: jobId }),
              (job) => modules.jobDetails({ job, formats: formatters, now: platform.now() }),
            ),
            headingEnd: modules.jobsHeading(),
            restartScheduled: commandContext.restartScheduled === true,
          }}
          workspace={{
            store,
            workspace,
            views,
            roots,
            settings,
            deviceSettings: shape.deviceSettings,
            saveDeviceSettings: shape.saveDeviceSettings,
            tabDefaults,
            collator,
            narrowing: modules.narrowing,
            panelFooter: modules.panelFooter,
            pathRowEnd: pathRowEndWithHome({ t, registry, store, run }, modules.pathRowEnd),
            placesSections: modules.placesSections,
            listGesture: modules.listGesture,
            listOverlay: modules.listOverlay,
            signals,
            listEvents,
            onLongPress: longPress,
            handlers: panels.handlers,
            viewportWidth: () => shape.width,
            run,
            openFolder: panels.openFolder,
            onMenu: menus.setMenu,
          }}
          surface={surface}
          bar={{
            keymap,
            registry,
            context: commandContext,
            hasDraft,
            actionBar,
            selection: shownSelection,
            formats: formatters,
            run,
            onMenu: menus.setMenu,
          }}
        />
      )}
      <JobQuestions
        jobs={jobs}
        loaded={data.jobsLoaded}
        roots={roots}
        formats={formatters}
        questions={questions}
        onQuestions={setQuestions}
        onNotice={notices.setNotice}
      />
      <PluginDialogs shell={shell} platform={platform} onNotice={notices.setNotice} />
      <RestartOverlay onReload={onReload} />
      <ShellDialogs
        t={t}
        registry={registry}
        keymap={keymap}
        actionBar={actionBar}
        commandContext={commandContext}
        hasDraft={hasDraft}
        run={run}
        menu={menus.menu}
        onMenuClose={() => menus.setMenu(null)}
        files={files}
        defaultPolicy={settings.defaultConflictPolicy}
        picker={picker}
        roots={roots}
        modules={modules}
        onOpenFolder={panels.openFolder}
        clipboard={clipboard}
        dialogs={dialogs}
        settings={settings}
        deviceSettings={shape.deviceSettings}
        saving={save.isPending}
        info={menus.info}
        formats={formatters}
        onInfoClose={() => menus.setInfo(null)}
      />
    </UiRoot>
  );
}
