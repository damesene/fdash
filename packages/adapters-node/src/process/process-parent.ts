import { readFile } from "node:fs/promises";

/**
 * Whether `parent` started the process and still runs; `undefined` when that cannot be told (always, except
 * on Linux). `parent` is the id that process knows itself by, which in a container differs from the one seen
 * from outside. Once the parent has ended another process takes its place, so the answer never changes back.
 */
export async function isChildOf(
  pid: number,
  parent: number,
  platform: NodeJS.Platform = process.platform,
): Promise<boolean | undefined> {
  if (platform !== "linux") return undefined;
  // 0 is a parent this process cannot see, outside its container.
  const startedBy = await statusOf(pid, /^PPid:\s*([1-9]\d*)$/m);
  // Its ids from the outermost container to its own.
  const own = startedBy === undefined ? undefined : await statusOf(startedBy, /^NSpid:.*?(\d+)$/m);
  return own === undefined ? undefined : own === parent;
}

async function statusOf(pid: number, field: RegExp): Promise<number | undefined> {
  try {
    const value = field.exec(await readFile(`/proc/${pid}/status`, "utf8"))?.[1];
    return value === undefined ? undefined : Number(value);
  } catch {
    // It has ended, or belongs to a user whose processes are hidden.
    return undefined;
  }
}
