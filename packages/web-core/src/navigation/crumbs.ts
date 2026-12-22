import { formatSegmentDisplay, type RootDto, type VfsPathDto } from "@fdash-app/contracts";
import type { TabLocation } from "../workspace/workspace-state.ts";

export interface Crumb {
  readonly label: string;
  readonly location: TabLocation;
}

/**
 * Breadcrumbs of a location: the roots overview, the root, then each folder. Inside a mounted
 * archive the chain continues from the archive's own crumbs (brief 11.2: the path bar shows the
 * chain of sources).
 */
export function crumbsOf(
  location: TabLocation,
  roots: readonly RootDto[],
  rootsLabel: string,
): readonly Crumb[] {
  if (location === null) return [{ label: rootsLabel, location: null }];
  const base: readonly Crumb[] =
    location.mount === undefined
      ? [
          { label: rootsLabel, location: null },
          {
            label: roots.find((root) => root.path.rootId === location.rootId)?.label ?? location.rootId,
            location: { rootId: location.rootId, segments: [] },
          },
        ]
      : crumbsOf(location.mount.source, roots, rootsLabel).map((crumb, index, all) =>
          // The archive itself leads into the mount.
          index === all.length - 1 ? { ...crumb, location: { ...location, segments: [] } } : crumb,
        );
  return [
    ...base,
    ...location.segments.map((segment, index) => ({
      label: formatSegmentDisplay(segment),
      location: { ...location, segments: location.segments.slice(0, index + 1) },
    })),
  ];
}

/** A path as the user reads it in messages: root label and names, e.g. "Media / Movies / a.mkv". */
export function pathLabel(path: VfsPathDto, roots: readonly RootDto[], rootsLabel: string): string {
  const folders = crumbsOf(
    path.segments.length === 0 ? path : { ...path, segments: path.segments.slice(0, -1) },
    roots,
    rootsLabel,
  )
    .slice(1)
    .map((crumb) => crumb.label);
  const last = path.segments.at(-1);
  return [...folders, ...(last === undefined ? [] : [formatSegmentDisplay(last)])].join(" / ");
}
