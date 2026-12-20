/** The part of `Storage` the app uses. */
export type SessionStore = Pick<Storage, "getItem" | "setItem">;

/**
 * `sessionStorage`, or a store in memory when the browser refuses it (blocked storage, some private
 * modes): reading the property itself may throw. The app then still starts; only the "reload once"
 * guards forget their state on reload.
 */
export function sessionStore(): SessionStore {
  try {
    const storage = window.sessionStorage;
    const probe = "fdash.probe";
    storage.setItem(probe, "1");
    storage.removeItem(probe);
    return storage;
  } catch {
    const memory = new Map<string, string>();
    return {
      getItem: (key) => memory.get(key) ?? null,
      setItem: (key, value) => {
        memory.set(key, value);
      },
    };
  }
}
