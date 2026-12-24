/** How often a start is tried whose pipes another program held. */
const MAX_ATTEMPTS = 5;

/**
 * Tries `spawn` again while it throws `EBUSY`: on Windows another program can connect to a pipe of the
 * child just before libuv does, and then no child starts (docs/progress/rust-desktop.md, section 6). The
 * next try has pipes with other names.
 */
export function spawnRetryingBusy<T>(spawn: () => T, attempts: number = MAX_ATTEMPTS): T {
  try {
    return spawn();
  } catch (error) {
    if (attempts <= 1 || (error as { code?: unknown }).code !== "EBUSY") throw error;
    return spawnRetryingBusy(spawn, attempts - 1);
  }
}
