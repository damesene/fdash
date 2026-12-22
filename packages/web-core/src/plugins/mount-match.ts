import type { PluginDto, VfsPathDto } from "@fdash-app/contracts";
import { matchedExtension } from "./file-match.ts";

/**
 * Whether Enter may open a file as a folder (brief 8.6, m6-plan item 17), decided from the plugin
 * list the client keeps (loaded once, refreshed when plugins change): only a file whose name ends
 * with an extension an enabled plugin's VFS provider declares can, since the core offers a provider
 * on Enter only for its extensions (the signature is checked there). Every other file opens without
 * asking the core. While the list is not loaded yet, or the name is not text, the core is asked.
 */
export function mayOpenAsFolder(plugins: readonly PluginDto[] | undefined, path: VfsPathDto): boolean {
  if (plugins === undefined) return true;
  const name = path.segments.at(-1);
  if (name === undefined) return false;
  if (typeof name !== "string") return true;
  return plugins.some(
    (plugin) =>
      plugin.status === "enabled" &&
      (plugin.vfsProviders ?? []).some(
        (provider) => matchedExtension(name, provider.extensions) !== undefined,
      ),
  );
}
