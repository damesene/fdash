import {
  checkViewState,
  formatSegmentDisplay,
  type VfsPathDto,
  VfsPathSchema,
  type ViewState,
} from "@fdash-app/contracts";
import { crumbsOf } from "../../navigation/crumbs.ts";
import { isRecord } from "../../workspace/is-record.ts";
import type { KindTab, TabDataCodec, TabKind, TabPlace } from "../tab-kind.ts";

/** What a viewer's tab knows. */
export interface ViewerData {
  /** The viewer's id (`text-viewer.text`), without a version: an updated plugin opens it with its new page. */
  readonly viewerId: string;
  /** The file shown now; a page that steps through its folder changes it. */
  readonly path: VfsPathDto;
  /** The id of the tab it was opened from, to go back to; that tab may be gone. */
  readonly opener: string | null;
  /**
   * Where the user is in the file, as the viewer's page saved it; `null`: nothing saved. It belongs to
   * this viewer and this file, so a change of either drops it (`viewer-tabs.ts`).
   */
  readonly state: ViewState;
}

const VIEWER_CODEC: TabDataCodec<ViewerData> = {
  version: 2,
  // Ids are new after a reload, so the opener is stored by its place.
  encode: ({ viewerId, path, opener, state }, placeOf) => ({
    viewerId,
    path,
    opener: opener === null ? null : placeOf(opener),
    state,
  }),
  decode: (version, raw, { tabAt }) => {
    if (version !== VIEWER_CODEC.version || !isRecord(raw)) return undefined;
    const path = VfsPathSchema.safeParse(raw.path);
    if (typeof raw.viewerId !== "string" || !path.success || path.data.segments.length === 0)
      return undefined;
    const place = decodePlace(raw.opener);
    const state = checkViewState(raw.state);
    return {
      viewerId: raw.viewerId,
      path: path.data,
      opener: place === undefined ? null : (tabAt(place) ?? null),
      state: state.ok ? state.state : null,
    };
  },
};

function decodePlace(raw: unknown): TabPlace | undefined {
  return isRecord(raw) && typeof raw.panel === "number" && typeof raw.index === "number"
    ? { panel: raw.panel, index: raw.index }
    : undefined;
}

/** A tab that shows a file in a plugin's viewer (ADR-0038). */
export const VIEWER_KIND: TabKind<ViewerData> = {
  id: "viewer",
  inTabSets: false,
  codec: VIEWER_CODEC,
  namePath: ({ path }, { roots, rootsLabel }) =>
    crumbsOf(path, roots, rootsLabel)
      .slice(1)
      .map((crumb) => crumb.label),
  icon: () => "file",
  folder: ({ path }) => ({ ...path, segments: path.segments.slice(0, -1) }),
  openPaths: ({ path }) => [path],
  opener: ({ opener }) => opener,
  leaveCommand: "viewer.close",
  detached: { merge: ({ opener }, reported) => ({ ...reported, opener }) },
  // Escape closes, and the key that opened the viewer goes back and leaves it open (plan 3.3).
  keys: (chordsOf) =>
    new Map([
      ...chordsOf("entry.view").map((chord) => [chord, "viewer.back"] as const),
      ["Escape", "viewer.close"],
    ]),
  copy: (data) => data,
};

export function withViewer(data: ViewerData): KindTab {
  return { kindId: VIEWER_KIND.id, kindData: data };
}

/** What a viewer's tab knows; `undefined` for a tab of another kind. */
export function viewerData(tab: KindTab): ViewerData | undefined {
  return tab.kindId === VIEWER_KIND.id ? (tab.kindData as ViewerData) : undefined;
}

/** The name of the file a viewer shows. */
export function viewedName({ path }: Pick<ViewerData, "path">): string {
  const last = path.segments.at(-1);
  return last === undefined ? "" : formatSegmentDisplay(last);
}
