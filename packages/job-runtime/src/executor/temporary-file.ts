import type { VfsProvider } from "@fdash-app/application";
import type { DomainError, Result, VfsPath } from "@fdash-app/domain";

/**
 * Makes a temporary file or link of this job at `path` with `make`, which refuses an existing item.
 * One of the same name can only survive from a killed earlier attempt: it is removed and `make` runs
 * once more. Nothing is looked up when there is none, which is nearly always.
 */
export async function makeTemporary(
  provider: VfsProvider,
  path: VfsPath,
  make: () => Promise<Result<void, DomainError>>,
): Promise<Result<void, DomainError>> {
  const made = await make();
  if (made.ok || made.error.code !== "ALREADY_EXISTS") return made;
  await provider.remove(path, { recursive: false });
  return make();
}
