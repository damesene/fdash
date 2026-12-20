import type { VfsPathDto } from "@fdash/contracts";
import type { CallOptions, ClientResult, CoreClient } from "@fdash/web-core";

/**
 * Resolves a path typed into the path bar (text form, `media:/Movies`) to a folder. The core parses
 * the text (the web app has no parser of its own) and tells whether it is a folder.
 */
export async function resolveTypedPath(
  client: CoreClient,
  text: string,
  options: CallOptions = {},
): Promise<ClientResult<VfsPathDto | null>> {
  const trimmed = text.trim();
  if (/^[^/]*:\/?$/.test(trimmed)) {
    const root = await client.getRoot(trimmed.endsWith("/") ? trimmed : `${trimmed}/`, options);
    return root.ok ? { ok: true, value: root.value.path } : root;
  }
  const stat = await client.stat(trimmed, options);
  if (!stat.ok) return stat;
  return { ok: true, value: stat.value.kind === "directory" ? stat.value.path : null };
}
