/** The version of a crate in the text of a `Cargo.lock`, the highest when it is there more than once. */
export function lockedVersion(lock: string, crate: string): string | undefined {
  const versions = [...lock.matchAll(/^name = "([^"]+)"\r?\nversion = "([^"]+)"/gm)]
    .filter(([, name]) => name === crate)
    .map(([, , version]) => version ?? "");
  return versions.sort((a, b) => majorOf(a) - majorOf(b)).at(-1);
}

export interface Support {
  readonly state: "supported" | "endsSoon" | "ended";
  /** The day the last security fixes are due (`2027-02-21`). */
  readonly end: string;
}

/** How long before the end the check starts to warn. */
const NOTICE_DAYS = 21;

export function majorOf(version: string): number {
  const major = Number.parseInt(version, 10);
  if (!Number.isSafeInteger(major)) throw new Error(`'${version}' is not a version`);
  return major;
}

/**
 * Whether wasmtime still gets security fixes in this major version: for 24 months after its release
 * when the number is a multiple of 12, otherwise for 2
 * (https://docs.wasmtime.dev/stability-release.html, read 2026-12-24).
 */
export function wasmtimeSupport(version: string, released: Date, now: Date): Support {
  const months = majorOf(version) % 12 === 0 ? 24 : 2;
  const end = new Date(released);
  end.setUTCDate(1);
  end.setUTCMonth(end.getUTCMonth() + months);
  const days = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0)).getUTCDate();
  end.setUTCDate(Math.min(released.getUTCDate(), days));
  const left = end.getTime() - now.getTime();
  const state = left < 0 ? "ended" : left < NOTICE_DAYS * 86_400_000 ? "endsSoon" : "supported";
  return { state, end: end.toISOString().slice(0, 10) };
}
