import type { CommandRegistry, ListingNarrowing, PanelIndex, Row, TabState } from "@fdash/web-core";
import { useQueryClient } from "@tanstack/react-query";
import {
  createElement,
  Fragment,
  type ReactNode,
  type RefObject,
  useEffect,
  useReducer,
  useRef,
  useState,
} from "react";
import { useCoreClient } from "../features/core-client-context.tsx";
import type { RunExtra } from "../features/shell/use-shell-context.ts";
import { userDataAccess } from "../features/user-data/user-data-sync.ts";
import type { WorkspaceStore } from "../features/workspace/workspace-store.ts";
import type { AppContext } from "../ui/app-shell-parts.ts";
import { focusPanelList } from "./focus-panel-list.ts";
import { enabledWebModules } from "./registry.ts";
import type { ModuleHost, ModuleInstance, WebModule } from "./web-module.ts";

/** The shell's services a module reaches through its host, bound once the shell has them. */
interface ShellServices {
  readonly run: (commandId: string, extra?: RunExtra) => void;
  readonly focusList: ModuleHost["focusList"];
}

/** The modules running in the shell, through their extension points. */
export interface Modules {
  /** How a tab's view is narrowed (the first module that narrows it), `null` when nothing does. */
  readonly narrowing: (tab: TabState) => ListingNarrowing | null;
  /** Text typed in a file list; nothing happens when no module takes it. */
  readonly type: (text: string) => void;
  /** What the modules show at the bottom of a panel. */
  readonly panelFooter: (panel: PanelIndex, tabId: string) => ReactNode;
  readonly instances: readonly ModuleInstance[];
  /** Where {@link useModuleShell} binds the shell's services. */
  readonly services: RefObject<ShellServices | null>;
}

/**
 * Starts the modules once (`modules` for tests; the registry's enabled modules otherwise) and
 * renders the shell again whenever one of them changed. Their host reaches the shell's services
 * that {@link useModuleShell} binds later in the render.
 */
export function useModules(store: WorkspaceStore, modules?: readonly WebModule[]): Modules {
  const services = useRef<ShellServices | null>(null);
  const client = useCoreClient();
  const queryClient = useQueryClient();
  const [instances] = useState(() => {
    const host: ModuleHost = {
      store,
      userData: userDataAccess(client, queryClient),
      run: (commandId, extra) => services.current?.run(commandId, extra),
      focusList: (panel, options) => services.current?.focusList(panel, options),
    };
    return (modules ?? enabledWebModules()).map((module) => module.create(host));
  });
  const [, changed] = useReducer((count: number) => count + 1, 0);
  useEffect(() => {
    const stops = instances.map((instance) => instance.subscribe(changed));
    return () => {
      for (const stop of stops) stop();
    };
  }, [instances]);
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
    panelFooter: (panel, tabId) =>
      instances.map((instance, index) =>
        createElement(Fragment, { key: index }, instance.panelFooter?.({ panel, tabId }) ?? null),
      ),
  };
}

/** What {@link useModuleShell} binds: the command registry, `run` and the panels' lists. */
export interface ModuleShell {
  readonly store: WorkspaceStore;
  readonly registry: CommandRegistry<AppContext>;
  readonly run: (commandId: string, extra?: RunExtra) => void;
  readonly rowsRef: RefObject<readonly [readonly Row[], readonly Row[]]>;
  readonly focusList: (panel: PanelIndex) => void;
}

/** Binds the shell's services to the modules and registers their commands while the shell runs. */
export function useModuleShell(modules: Modules, shell: ModuleShell): void {
  const { store, rowsRef, focusList, run, registry } = shell;
  modules.services.current = {
    run,
    focusList: (panel, options) => focusPanelList(store, rowsRef.current[panel], panel, options, focusList),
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
