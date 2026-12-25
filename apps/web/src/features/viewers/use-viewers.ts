import type { PluginDto, VfsPathDto } from "@fdash-app/contracts";
import {
  activeTab,
  fileTypeTable,
  hasContentRules,
  type InputMode,
  needsTouchLayout,
  type OpenBesideContext,
  openViewer,
  pageById,
  switchViewer,
  type ViewedFile,
  type ViewerControls,
  type ViewerMatches,
  type ViewerOption,
  viewerById,
  viewersFor,
} from "@fdash-app/web-core";
import type { TFunction } from "i18next";
import { useCallback, useMemo, useRef, useState } from "react";
import { useContentTypes } from "../plugins/use-content-types.ts";
import { useSettings } from "../settings/use-settings.ts";
import type { WorkspaceStore } from "../workspace/workspace-store.ts";
import type { ViewerWindow } from "./use-viewer-window.ts";

/** The "Open with…" question: every viewer that opens the file, the default first (maybe none). */
export interface ViewerQuestion {
  readonly path: VfsPathDto;
  readonly name: string;
  readonly matches: ViewerMatches;
  /** The viewer's tab the choice replaces; else it opens a tab, from the tab `opener`. */
  readonly tabId?: string;
  readonly opener: string;
}

export interface ViewerDeps {
  readonly t: TFunction;
  readonly plugins: readonly PluginDto[];
  readonly input: InputMode;
  readonly saveDefaultViewers: (defaultViewers: Readonly<Record<string, string>>, done: string) => void;
  /** Downloads a file ("Download" in "Open with…"). */
  readonly download: (path: VfsPathDto) => void;
  readonly store: WorkspaceStore;
  /** What decides where a viewer opens, asked when it does: the window may change while the probe runs. */
  readonly openContext: () => OpenBesideContext;
  readonly viewerWindow: Pick<ViewerWindow, "control" | "opened">;
}

/**
 * The viewers of plugins (brief 8.7, owner decision 2026-12-21): which open a file (web-core
 * `viewersFor`, with the user's "Always use" choices from the settings), opening it in a
 * tab (web-core `openViewer`) and the "Open with…" question. Commands reach it through `ViewerControls`. Opening a file asks the
 * content probe first (ADR-0034, `open` look, cached per file revision), so a file whose content
 * tells another type than its name opens in that type's viewer; counting viewers (whether View is
 * offered) uses what is known of the type already.
 */
export function useViewers(deps: ViewerDeps) {
  const { t, plugins, input, saveDefaultViewers, download, store, viewerWindow } = deps;
  const settings = useSettings().data?.settings;
  const choices = settings?.defaultViewers;
  const fileTypes = useMemo(() => fileTypeTable(plugins), [plugins]);
  const contentTypes = useContentTypes();
  const matchesOf = useCallback(
    (name: string, contentType: string | null | undefined) =>
      viewersFor(plugins, {
        name,
        input,
        fileTypes,
        choices: choices ?? {},
        ...(contentType == null ? {} : { contentType }),
      }),
    [plugins, input, fileTypes, choices],
  );
  /** The file's viewers by its content's type, asked of the probe when not known yet. */
  const probedMatches = useCallback(
    async (file: ViewedFile) =>
      matchesOf(file.name, hasContentRules(fileTypes) ? await contentTypes.probe(file, "open") : undefined),
    [matchesOf, contentTypes, fileTypes],
  );
  const openContext = useRef(deps.openContext);
  openContext.current = deps.openContext;
  const [question, setQuestion] = useState<ViewerQuestion | null>(null);
  const { control, opened } = viewerWindow;

  /** Shows the file in a tab; asked again after the probe, the workspace may have changed meanwhile. */
  const show = useCallback(
    (path: VfsPathDto, viewer: ViewerOption, opener: string) => {
      opened();
      openViewer(openContext.current(), { viewerId: viewer.id, path, opener });
    },
    [opened],
  );

  const controls = useMemo(
    (): ViewerControls => ({
      count: (file) => matchesOf(file.name, contentTypes.best(file)).viewers.length,
      hasOther: (file, viewerId) =>
        matchesOf(file.name, contentTypes.best(file)).viewers.some((viewer) => viewer.id !== viewerId),
      view: (file) => {
        const opener = activeTab(store.getState()).id;
        void probedMatches(file).then((matches) => {
          const [first] = matches.viewers;
          // No viewer opens what the content is: ask, as "Open with…" does.
          if (first === undefined) setQuestion({ path: file.path, name: file.name, matches, opener });
          else show(file.path, first, opener);
        });
      },
      // Also with no viewer: the question then offers Download only (owner decision 2026-12-22).
      chooseViewer: (file, tabId) => {
        const opener = activeTab(store.getState()).id;
        void probedMatches(file).then((matches) =>
          setQuestion({
            path: file.path,
            name: file.name,
            matches,
            opener,
            ...(tabId === undefined ? {} : { tabId }),
          }),
        );
      },
      ...(control === undefined ? {} : { fullWindow: control }),
    }),
    [matchesOf, probedMatches, contentTypes, show, store, control],
  );

  /** Opens the file of the question in a viewer; `always` remembers it for the file's extension. */
  const choose = useCallback(
    (viewer: ViewerOption, always: boolean) => {
      if (question === null) return;
      setQuestion(null);
      const { path, tabId, opener } = question;
      if (tabId === undefined) show(path, viewer, opener);
      else switchViewer({ workspace: store.getState(), dispatch: store.dispatch }, tabId, viewer.id);
      const { extension } = question.matches;
      if (always && extension !== "") {
        saveDefaultViewers(
          { ...(choices ?? {}), [extension]: viewer.id },
          t("viewers.remembered", { viewer: viewer.title, extension }),
        );
      }
    },
    [question, show, store, choices, saveDefaultViewers, t],
  );

  /** Downloads the file of the question ("Download" in "Open with…"). */
  const downloadAsked = useCallback(() => {
    if (question === null) return;
    setQuestion(null);
    download(question.path);
  }, [question, download]);

  // A viewer for a mouse alone stays open when the input turns to touch (a tablet taken off its keyboard):
  // which viewers fit is for choosing one, and for a workspace restored on a phone.
  const mouse = useRef<InputMode | null>(null);
  if (!needsTouchLayout(input)) mouse.current = input;
  const openInput = mouse.current ?? input;

  return {
    controls,
    question,
    choose,
    download: downloadAsked,
    dismissQuestion: useCallback(() => setQuestion(null), []),
    /** The viewer with an id, when it can be shown here (web-core `viewerById`). */
    viewerOf: useCallback((id: string) => viewerById(plugins, id, openInput), [plugins, openInput]),
    /** The page of a plugin's own with an id (web-core `pageById`). */
    pageOf: useCallback((id: string) => pageById(plugins, id, openInput), [plugins, openInput]),
    /** The theme the pages follow; a change is sent to the open pages. */
    themeKey: settings?.theme ?? "system",
  };
}
