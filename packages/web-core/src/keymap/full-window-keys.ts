/**
 * The keys that work while a view covers the whole window (a viewer, ADR-0038), by chord. The
 * same ones reach fdash from the view's page, which gets them as `init.appKeys`; no other key of
 * the app runs then, as what it would act on is behind the view.
 */
export const FULL_WINDOW_KEYS: ReadonlyMap<string, string> = new Map([
  ["Escape", "viewer.close"],
  ["F3", "viewer.close"],
]);
