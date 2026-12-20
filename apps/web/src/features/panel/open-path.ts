import { ROOTS_TEXT } from "@fdash/contracts";
import type { CallOptions, ClientResult, CoreClient, TabLocation } from "@fdash/web-core";

/** What a typed path leads to: a location (a folder, or `null` for the roots overview), or `null` when it is not a folder. */
type TypedPath = { readonly location: TabLocation } | null;

/**
 * Resolves a path typed into the path bar (text form, `/media/Movies`; `/` is the roots overview)
 * to a location. The core parses the text (the web app has no parser of its own) and tells whether
 * it is a folder. A trailing `/` is forgiven (`/media/Movies/`); the old `media:/Movies` form is
 * not accepted (decisions log, 2026-12-20).
 */
export async function resolveTypedPath(
  client: CoreClient,
  text: string,
  options: CallOptions = {},
): Promise<ClientResult<TypedPath>> {
  let trimmed = text.trim();
  if (trimmed === ROOTS_TEXT) return { ok: true, value: { location: null } };
  // `…zip:/` is the root of a mount and keeps its slash.
  if (trimmed.endsWith("/") && !trimmed.endsWith(":/")) trimmed = trimmed.slice(0, -1);
  if (/^\/[^/]*$/.test(trimmed)) {
    const root = await client.getRoot(trimmed, options);
    return root.ok ? { ok: true, value: { location: root.value.path } } : root;
  }
  const stat = await client.stat(trimmed, options);
  if (!stat.ok) return stat;
  return { ok: true, value: stat.value.kind === "directory" ? { location: stat.value.path } : null };
}
