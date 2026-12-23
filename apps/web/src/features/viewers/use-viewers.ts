import { formatSegmentDisplay, type PluginDto, type VfsPathDto } from "@fdash-app/contracts";
import {
  fileTypeTable,
  hasContentRules,
  type ViewedFile,
  type ViewerControls,
  type ViewerMatches,
  type ViewerOption,
  viewersFor,
} from "@fdash-app/web-core";
import type { TFunction } from "i18next";
import { useCallback, useMemo, useRef, useState } from "react";
import { useContentTypes } from "../plugins/use-content-types.ts";
import { useSettings } from "../settings/use-settings.ts";
import type { PostMessage } from "../shell/use-status-messages.ts";

/**
 * The viewer that is open: the file it was opened on (its page stays loaded for it), the file it
 * shows now (another of the folder once the page reported one, OQ-12) and how many viewers open it.
 */
export interface OpenViewer {
  readonly path: VfsPathDto;
  readonly name: string;
  readonly viewer: ViewerOption;
  readonly count: number;
  readonly showing: { readonly path: VfsPathDto; readonly name: string };
}

/** The "Open with…" question: every viewer that opens the file, the default first (maybe none). */
export interface ViewerQuestion {
  readonly path: VfsPathDto;
  readonly name: string;
  readonly matches: ViewerMatches;
}

export interface ViewerDeps {
  readonly t: TFunction;
  readonly plugins: readonly PluginDto[];
  readonly pointer: "fine" | "coarse";
  readonly saveDefaultViewers: (defaultViewers: Readonly<Record<string, string>>, done: string) => void;
  /** Downloads a file ("Download" in "Open with…"). */
  readonly download: (path: VfsPathDto) => void;
  /** The open viewer shows another file of its folder now (web-core `followShownFile`). */
  readonly onShowing: (path: VfsPathDto) => void;
  readonly setNotice: PostMessage;
}

/**
 * The viewers of plugins (brief 8.7, owner decision 2026-12-21): which open a file (web-core
 * `viewersFor`, with the user's "Always use" choices from the settings), the open one and the
 * "Open with…" question. Commands reach it through `ViewerControls`. Opening a file asks the
 * content probe first (ADR-0034, `open` look, cached per file revision), so a file whose content
 * tells another type than its name opens in that type's viewer; counting viewers (whether View is
 * offered) uses what is known of the type already.
 */
export function useViewers(deps: ViewerDeps) {
  const { t, plugins, pointer, saveDefaultViewers, download, onShowing } = deps;
  const settings = useSettings().data?.settings;
  const choices = settings?.defaultViewers;
  const fileTypes = useMemo(() => fileTypeTable(plugins), [plugins]);
  const contentTypes = useContentTypes();
  const matchesOf = useCallback(
    (name: string, contentType: string | null | undefined) =>
      viewersFor(plugins, {
        name,
        input: pointer,
        fileTypes,
        choices: choices ?? {},
        ...(contentType == null ? {} : { contentType }),
      }),
    [plugins, pointer, fileTypes, choices],
  );
  /** The file's viewers by its content's type, asked of the probe when not known yet. */
  const probedMatches = useCallback(
    async (file: ViewedFile) =>
      matchesOf(file.name, hasContentRules(fileTypes) ? await contentTypes.probe(file, "open") : undefined),
    [matchesOf, contentTypes, fileTypes],
  );
  const [open, setOpen] = useState<OpenViewer | null>(null);
  const [question, setQuestion] = useState<ViewerQuestion | null>(null);
  const openRef = useRef(open);
  openRef.current = open;

  const show = useCallback((path: VfsPathDto, name: string, viewer: ViewerOption, count: number) => {
    setQuestion(null);
    setOpen({ path, name, viewer, count, showing: { path, name } });
  }, []);

  const controls = useMemo(
    (): ViewerControls => ({
      count: (row) =>
        matchesOf(
          row.displayName,
          contentTypes.best({ path: row.path, size: row.size, mtimeMs: row.mtimeMs }),
        ).viewers.length,
      view: (file) => {
        void probedMatches(file).then((matches) => {
          const [first] = matches.viewers;
          // No viewer opens what the content is: ask, as "Open with…" does.
          if (first === undefined) setQuestion({ path: file.path, name: file.name, matches });
          else show(file.path, file.name, first, matches.viewers.length);
        });
      },
      // Also with no viewer: the question then offers Download only (owner decision 2026-12-22).
      chooseViewer: (file) => {
        void probedMatches(file).then((matches) =>
          setQuestion({ path: file.path, name: file.name, matches }),
        );
      },
      shown: () => {
        const current = openRef.current;
        return current === null ? null : { ...current.showing, count: current.count };
      },
      close: () => setOpen(null),
    }),
    [matchesOf, probedMatches, contentTypes, show],
  );

  /** Opens the file of the question in a viewer; `always` remembers it for the file's extension. */
  const choose = useCallback(
    (viewer: ViewerOption, always: boolean) => {
      if (question === null) return;
      show(question.path, question.name, viewer, question.matches.viewers.length);
      const { extension } = question.matches;
      if (always && extension !== "") {
        saveDefaultViewers(
          { ...(choices ?? {}), [extension]: viewer.id },
          t("viewers.remembered", { viewer: viewer.title, extension }),
        );
      }
    },
    [question, show, choices, saveDefaultViewers, t],
  );

  /** The page reports the file it shows now: the dialog is named after it, the cursor follows. */
  const showing = useCallback(
    (path: VfsPathDto) => {
      const last = path.segments.at(-1);
      if (last === undefined) return;
      setOpen((current) =>
        current === null ? null : { ...current, showing: { path, name: formatSegmentDisplay(last) } },
      );
      onShowing(path);
    },
    [onShowing],
  );

  /** Downloads the file of the question ("Download" in "Open with…"). */
  const downloadAsked = useCallback(() => {
    if (question === null) return;
    setQuestion(null);
    download(question.path);
  }, [question, download]);

  return {
    controls,
    open,
    question,
    choose,
    showing,
    download: downloadAsked,
    dismissQuestion: useCallback(() => setQuestion(null), []),
    /** The theme the pages follow; a change is sent to the open page. */
    themeKey: settings?.theme ?? "system",
  };
}
