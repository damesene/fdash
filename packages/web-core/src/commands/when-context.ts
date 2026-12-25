/**
 * The values of the when-clause context keys (`WHEN_CONTEXT_KEYS` in contracts, ADR-0025), from the
 * model the commands see. One place decides them, so a plugin's `when`, a command variant and a
 * test read the same values.
 */
import type { VfsPathDto, WhenContextKey, WhenLookup, WhenValue } from "@fdash-app/contracts";
import { DEFAULT_INPUT } from "../layout/layout-policy.ts";
import { extensionOf, isEntryRow, type Row } from "../listing/listing-view.ts";
import { targetRows } from "../listing/target-rows.ts";
import { inSelectionMode } from "../listing/touch-interaction.ts";
import { activeFolder, activeTab } from "../workspace/workspace-state.ts";
import type { FileContext } from "./file-commands.ts";

/** Where the core runs and what the environment can do natively (brief 18). */
export interface PlatformInfo {
  readonly host: "server" | "desktop";
  readonly capabilities: {
    readonly openWithSystem: boolean;
    readonly revealInOs: boolean;
    readonly dragOut: boolean;
    readonly systemTrash: boolean;
  };
}

/** The web: the core runs on a server, nothing native. */
export const WEB_PLATFORM: PlatformInfo = {
  host: "server",
  capabilities: { openWithSystem: false, revealInOs: false, dragOut: false, systemTrash: false },
};

/** What the context keys are computed from: the file commands' context plus the environment. */
export interface WhenContextSource extends FileContext {
  /** The environment; {@link WEB_PLATFORM} when not given. */
  readonly platform?: PlatformInfo;
}

export type WhenContext = Readonly<Record<WhenContextKey, WhenValue>>;

/** Every context key's value now. */
export function whenContext(source: WhenContextSource): WhenContext {
  const tab = activeTab(source.workspace);
  const folder = activeFolder(source.workspace);
  const location = folder?.location ?? null;
  const rows = source.rowsOf(source.workspace.activePanel) ?? [];
  const targets =
    folder === undefined || location === null
      ? []
      : targetRows(folder, rows, source.menuScope).filter(isEntryRow);
  const kinds = distinct(targets.map((row) => row.kind));
  const extensions = distinct(targets.map(dottedExtension));
  const platform = source.platform ?? WEB_PLATFORM;
  const input = source.input ?? DEFAULT_INPUT;
  return {
    selectionCount: folder?.selection.length ?? 0,
    targetCount: targets.length,
    targetKinds: kinds,
    selectionKinds: kinds,
    allFiles: targets.length > 0 && targets.every((row) => row.kind === "file"),
    allFolders: targets.length > 0 && targets.every((row) => row.kind === "directory"),
    targetExtensions: extensions,
    fileExtensions: extensions,
    hasListing: folder !== undefined,
    inFolder: location !== null,
    inMount: location?.mount !== undefined,
    rootWritable: location !== null && source.isWritable(rootOf(location)),
    folderWritable: location !== null && source.isWritable(location),
    showHidden: folder?.showHidden ?? false,
    sortKey: folder?.sort.key ?? "",
    sortDescending: folder?.sort.dir === "desc",
    viewMode: folder?.viewMode ?? "",
    tabLocked: tab.locked,
    selectionMode: inSelectionMode(folder),
    layout: source.layout ?? "dual",
    input,
    pointer: input,
    host: platform.host,
    canOpenWithSystem: platform.capabilities.openWithSystem,
    canRevealInOs: platform.capabilities.revealInOs,
    canDragOut: platform.capabilities.dragOut,
    canUseSystemTrash: platform.capabilities.systemTrash,
  };
}

/** Reads keys of {@link whenContext}, computed once on first use; unknown keys are `undefined`. */
export function whenLookup(source: WhenContextSource): WhenLookup {
  let values: WhenContext | undefined;
  return (key) => {
    values ??= whenContext(source);
    return Object.hasOwn(values, key) ? values[key as WhenContextKey] : undefined;
  };
}

/** `.zip` for `a.ZIP`; `""` for a folder or a name without an extension. */
function dottedExtension(row: Row): string {
  if (row.kind === "directory") return "";
  const extension = extensionOf(row).toLowerCase();
  return extension === "" ? "" : `.${extension}`;
}

/** The root a folder lies in, also for a folder inside an archive (the archive's root). */
function rootOf(path: VfsPathDto): VfsPathDto {
  const outer = path.mount === undefined ? path : rootOf(path.mount.source);
  return { rootId: outer.rootId, segments: [] };
}

function distinct(values: readonly string[]): readonly string[] {
  return [...new Set(values)];
}
