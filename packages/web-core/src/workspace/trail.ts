/**
 * The breadcrumb trail of a tab (owner decision 2026-12-20): going up to a folder on the trail
 * keeps the deeper folders in the path row, so the way back down stays one click away; opening a
 * folder off the trail starts a new trail there.
 */
import { sameLocation, type TabLocation } from "./workspace-state.ts";

/**
 * Whether `ancestor` is `location` or one of the folders above it: the roots overview, the root,
 * each parent folder and, inside a mounted archive, the archive's root and the folders above it.
 */
export function isWithin(ancestor: TabLocation, location: TabLocation): boolean {
  if (ancestor === null) return true;
  if (location === null) return false;
  if (sameMount(ancestor, location)) {
    return (
      ancestor.segments.length <= location.segments.length &&
      sameLocation(ancestor, { ...location, segments: location.segments.slice(0, ancestor.segments.length) })
    );
  }
  if (location.mount === undefined) return false;
  // Above the archive's root come the folders that hold the archive.
  const source = location.mount.source;
  return source !== null && isWithin(ancestor, { ...source, segments: source.segments.slice(0, -1) });
}

/** The trail after the tab moved from its trail to `location`. */
export function trailAfter(trail: TabLocation, location: TabLocation): TabLocation {
  return isWithin(location, trail) ? trail : location;
}

/** Same root and the same chain of mounted archives (the names inside may differ). */
function sameMount(a: NonNullable<TabLocation>, b: NonNullable<TabLocation>): boolean {
  return sameLocation({ ...a, segments: [] }, { ...b, segments: [] });
}
