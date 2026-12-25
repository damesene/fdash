import type { PluginDto } from "@fdash-app/contracts";
import {
  type CommandRegistry,
  DEFAULT_INPUT,
  type DeviceSettings,
  type ListingNarrowing,
  moduleSetting,
  type PanelIndex,
  type Platform,
  type Row,
  type TabState,
} from "@fdash-app/web-core";
import { useQueryClient } from "@tanstack/react-query";
import {
  createElement,
  Fragment,
  type ReactNode,
  type RefObject,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import { useTranslation } from "react-i18next";
import { useCoreClient } from "../features/core-client-context.tsx";
import { jobsQueryKey } from "../features/jobs/use-jobs.ts";
import type { RowDecoratorsProps } from "../features/panel/row-decorations-context.tsx";
import type { RunExtra } from "../features/shell/use-shell-context.ts";
import { userDataAccess } from "../features/user-data/user-data-sync.ts";
import type { WorkspaceStore } from "../features/workspace/workspace-store.ts";
import type { AppContext } from "../ui/app-shell-parts.ts";
import { iconOf } from "../ui/command-icon.ts";
import { enabledWebModules } from "./registry.ts";
import type {
  FolderGroup,
  InstalledPluginParts,
  InstalledPluginProps,
  JobDetailProps,
  ListGestureListener,
  ListOverlayProps,
  ModuleHost,
  ModuleInstance,
  PlacesSectionProps,
  PluginsPageProps,
  PluginsTab,
  PluginsWatchProps,
  WebModule,
} from "./web-module.ts";

type Report = RowDecoratorsProps["report"];
const bound = new WeakMap<Report, Map<number, (leadingFor: Parameters<Report>[1]) => void>>();

/**
 * A list's `report` bound to one module's index, the same function every time, so a decorator may
 * report from an effect that depends on it without reporting on every render.
 */
function boundReport(report: Report, index: number): (leadingFor: Parameters<Report>[1]) => void {
  let byIndex = bound.get(report);
  if (byIndex === undefined) {
    byIndex = new Map();
    bound.set(report, byIndex);
  }
  let one = byIndex.get(index);
  if (one === undefined) {
    one = (leadingFor) => report(index, leadingFor);
    byIndex.set(index, one);
  }
  return one;
}

/** The shell's services a module reaches through its host, bound once the shell has them. */
interface ShellServices {
  readonly run: (commandId: string, extra?: RunExtra) => void;
  readonly focusList: ModuleHost["focusList"];
  readonly rowsOf: ModuleHost["rowsOf"];
  readonly input: ModuleHost["input"];
  readonly commandState: ModuleHost["commandState"];
  readonly notify: ModuleHost["notify"];
  readonly jobs: ModuleHost["jobs"];
  readonly plugins: ModuleHost["plugins"];
  readonly download: ModuleHost["download"];
  readonly pickFolder: ModuleHost["pickFolder"];
  readonly isWritable: ModuleHost["isWritable"];
  readonly upload: ModuleHost["upload"];
}

/** The modules running in the shell, through their extension points. */
export interface Modules {
  /** How a tab's view is narrowed (the first module that narrows it), `null` when nothing does. */
  readonly narrowing: (tab: TabState) => ListingNarrowing | null;
  /** Text typed in a file list; nothing happens when no module takes it. */
  readonly type: (text: string) => void;
  /** What the modules show at the bottom of a panel. */
  readonly panelFooter: (panel: PanelIndex, tabId: string) => ReactNode;
  /** What the modules show at the end of a tab's path row. */
  readonly pathRowEnd: (panel: PanelIndex, tabId: string) => ReactNode;
  /** The modules' sections of the places view. */
  readonly placesSections: (props: PlacesSectionProps) => ReactNode;
  /** The modules' folder groups of the folder picker. */
  readonly folderGroups: () => readonly FolderGroup[];
  /** The menus and dialogs the modules have open. */
  readonly overlays: () => ReactNode;
  /** What the modules add to the "File types" page. */
  readonly fileTypesSections: () => ReactNode;
  /** The tabs the modules add to the plugins page. */
  readonly pluginsTabs: (props: PluginsPageProps) => readonly PluginsTab[];
  /** The modules' lines under the title of the plugins page; `null` without one. */
  readonly pluginsSubtitles: (props: PluginsPageProps) => ReactNode;
  /** What the modules show above the plugins. */
  readonly pluginsHeadings: (props: PluginsPageProps) => ReactNode;
  /** What the modules have running while the settings are open. */
  readonly pluginsWatches: (props: PluginsWatchProps) => ReactNode;
  /** What the modules add to an installed plugin. */
  readonly installedPlugin: (props: InstalledPluginProps) => InstalledPluginParts;
  /** Whether a module has a menu or dialog open (an upload's question waits meanwhile). */
  readonly overlayOpen: () => boolean;
  /** The parts the modules add to a job row's second line, in module order. */
  readonly jobDetails: (props: JobDetailProps) => readonly string[];
  /** What the modules show on the jobs list's heading row. */
  readonly jobsHeading: () => ReactNode;
  /** Hands the shown list's gestures to every module that follows them. */
  readonly listGesture: ListGestureListener;
  /** What the modules draw over the shown list. */
  readonly listOverlay: (props: ListOverlayProps) => ReactNode;
  /**
   * The modules' decorators of a file list's rows, to render inside the list; each reads its own
   * device settings from `device` and reports its decorations with its module's index.
   */
  readonly rowDecorators: (props: RowDecoratorsProps & { readonly device: DeviceSettings }) => ReactNode;
  readonly instances: readonly ModuleInstance[];
  /** Where {@link useModuleShell} binds the shell's services. */
  readonly services: RefObject<ShellServices | null>;
}

/**
 * Starts the modules once (`modules` for tests; the registry's enabled modules otherwise) and
 * renders the shell again whenever one of them changed. Their host reaches the shell's services
 * that {@link useModuleShell} binds later in the render; once the shell is up, each module's
 * `start` runs.
 */
export function useModules(
  store: WorkspaceStore,
  platform: Pick<Platform, "newId" | "sharedFiles">,
  modules?: readonly WebModule[],
): Modules {
  const services = useRef<ShellServices | null>(null);
  const client = useCoreClient();
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  const [started] = useState(() => {
    const host: ModuleHost = {
      store,
      userData: userDataAccess(client, queryClient),
      t,
      run: (commandId, extra) => services.current?.run(commandId, extra),
      focusList: (panel) => services.current?.focusList(panel),
      rowsOf: (panel) => services.current?.rowsOf(panel) ?? [],
      input: () => services.current?.input() ?? DEFAULT_INPUT,
      commandState: (commandId, extra) =>
        services.current?.commandState(commandId, extra) ?? { enabled: false, icon: iconOf(undefined) },
      notify: (message, tone, action) => services.current?.notify(message, tone, action),
      newId: () => platform.newId(),
      client,
      jobs: () => services.current?.jobs() ?? [],
      reloadJobs: () => void queryClient.invalidateQueries({ queryKey: jobsQueryKey }),
      plugins: () => services.current?.plugins() ?? [],
      download: (url) => services.current?.download(url),
      sharedFiles: platform.sharedFiles,
      pickFolder: (request) => services.current?.pickFolder(request) ?? Promise.resolve(null),
      isWritable: (path) => services.current?.isWritable(path) ?? false,
      upload: (dir, files) => services.current?.upload(dir, files) ?? Promise.resolve(false),
    };
    return (modules ?? enabledWebModules()).map((module) => ({
      id: module.id,
      instance: module.create(host),
    }));
  });
  const instances = useMemo(() => started.map((entry) => entry.instance), [started]);
  const [, changed] = useReducer((count: number) => count + 1, 0);
  useEffect(() => {
    const stops = instances.map((instance) => instance.subscribe(changed));
    return () => {
      for (const stop of stops) stop();
    };
  }, [instances]);
  useEffect(() => {
    for (const instance of instances) instance.start?.();
  }, [instances]);
  /** What each module contributes to one slot, as siblings keyed by module. */
  const each = (slot: (instance: ModuleInstance) => ReactNode) =>
    instances.map((instance, index) => createElement(Fragment, { key: index }, slot(instance) ?? null));
  return {
    instances,
    services,
    narrowing: (tab) => {
      for (const instance of instances) {
        const narrowing = instance.narrowing?.(tab) ?? null;
        if (narrowing !== null) return narrowing;
      }
      return null;
    },
    type: (text) => {
      for (const instance of instances) if (instance.type?.(text) === true) return;
    },
    panelFooter: (panel, tabId) => each((instance) => instance.panelFooter?.({ panel, tabId })),
    pathRowEnd: (panel, tabId) => each((instance) => instance.pathRowEnd?.({ panel, tabId })),
    placesSections: (props) => each((instance) => instance.placesSection?.(props)),
    folderGroups: () => instances.flatMap((instance) => instance.folderGroups?.() ?? []),
    overlays: () => each((instance) => instance.overlay?.()),
    fileTypesSections: () => each((instance) => instance.fileTypesSection?.()),
    pluginsTabs: (props) => instances.flatMap((instance) => instance.pluginsTab?.(props) ?? []),
    pluginsSubtitles: (props) => {
      const some = instances.some((instance) => instance.pluginsSubtitle !== undefined);
      return some ? each((instance) => instance.pluginsSubtitle?.(props)) : null;
    },
    pluginsWatches: (props) => each((instance) => instance.pluginsWatch?.(props)),
    pluginsHeadings: (props) => each((instance) => instance.pluginsHeading?.(props)),
    installedPlugin: (props) => ({
      action: each((instance) => instance.installedPlugin?.(props).action),
      note: each((instance) => instance.installedPlugin?.(props).note),
      details: each((instance) => instance.installedPlugin?.(props).details),
    }),
    overlayOpen: () => instances.some((instance) => (instance.overlay?.() ?? null) !== null),
    jobsHeading: () => each((instance) => instance.jobsHeading?.()),
    listGesture: {
      move: (state) => {
        for (const instance of instances) instance.listGesture?.move(state);
      },
      end: (kind) => {
        for (const instance of instances) instance.listGesture?.end(kind);
      },
    },
    listOverlay: (props) => each((instance) => instance.listOverlay?.(props)),
    rowDecorators: ({ rows, blocks, device, report }) =>
      started.map(({ id, instance }, index) =>
        createElement(
          Fragment,
          { key: index },
          instance.rowDecorator?.({
            rows,
            blocks,
            setting: (key) => moduleSetting(device, id, key),
            report: boundReport(report, index),
          }) ?? null,
        ),
      ),
    jobDetails: (props) =>
      instances.flatMap((instance) => {
        const detail = instance.jobDetail?.(props) ?? null;
        return detail === null ? [] : [detail];
      }),
  };
}

/**
 * What {@link useModuleShell} binds: the command registry and context, `run`, the panels' lists and
 * the status line.
 */
export interface ModuleShell {
  readonly registry: CommandRegistry<AppContext>;
  readonly context: () => AppContext;
  readonly run: (commandId: string, extra?: RunExtra) => void;
  readonly rowsRef: RefObject<readonly [readonly Row[], readonly Row[]]>;
  readonly focusList: (panel: PanelIndex) => void;
  readonly notify: ModuleHost["notify"];
  /** The installed plugins (`usePlugins`). */
  readonly plugins: { readonly list: readonly PluginDto[] };
  /** Has the browser download a URL (`Platform.download`). */
  readonly download: (url: string) => void;
  /** The folder picker (`useFolderPicker`). */
  readonly picker: { readonly pick: ModuleHost["pickFolder"] };
  readonly isWritable: ModuleHost["isWritable"];
  /** The core's upload path (`useFileActions`). */
  readonly files: { readonly upload: ModuleHost["upload"] };
}

/** Binds the shell's services to the modules and registers their commands while the shell runs. */
export function useModuleShell(modules: Modules, shell: ModuleShell): void {
  const { rowsRef, focusList, run, registry, context, notify, plugins, download } = shell;
  const { picker, isWritable, files } = shell;
  modules.services.current = {
    run,
    focusList,
    rowsOf: (panel) => rowsRef.current[panel],
    input: () => context().input,
    commandState: (commandId, extra) => ({
      enabled: registry.isEnabled(commandId, { ...context(), ...extra }),
      icon: iconOf(registry.get(commandId)),
    }),
    notify,
    jobs: () => context().jobs,
    plugins: () => plugins.list,
    download,
    pickFolder: picker.pick,
    isWritable,
    upload: files.upload,
  };
  useEffect(() => {
    const unregister = modules.instances.flatMap((instance) =>
      (instance.commands ?? []).map((command) => registry.register(command)),
    );
    return () => {
      for (const stop of unregister) stop();
    };
  }, [modules.instances, registry]);
}
