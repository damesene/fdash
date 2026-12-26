/** The part of `Storage` fdash uses. */
export type KeyValueStorage = Pick<Storage, "getItem" | "setItem">;

/** The page's `localStorage`, or `null` where the browser blocks it. */
export function browserStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
