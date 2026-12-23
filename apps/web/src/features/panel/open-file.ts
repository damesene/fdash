import { formatPathText, type PluginDto, type VfsPathDto } from "@fdash-app/contracts";
import { type CoreClient, type CoreClientError, mayOpenAsFolder } from "@fdash-app/web-core";

/** What mounting a file leads to. */
export interface MountFileActions {
  /** A plugin opened it (an archive): show its root. */
  readonly openFolder: (root: VfsPathDto) => void;
  readonly fail: (error: CoreClientError) => void;
  /** The installed plugins as last loaded (`undefined` before): their VFS providers' extensions. */
  readonly plugins: readonly PluginDto[] | undefined;
}

/** The Download command: the browser downloads the file, an archive too, never mounting it. */
export function downloadFile(client: CoreClient, path: VfsPathDto, download: (url: string) => void): void {
  download(client.contentUrl(formatPathText(path), "attachment"));
}

/**
 * Tap or Enter on a file (brief 8.12, web-core `openFile`): a file a VFS provider opens on Enter
 * (a `.zip`) is mounted and its root shown; resolves to `false` when no provider opens it (the
 * file then opens in a viewer). The core is asked only for a name a provider's extension matches
 * (m6-plan item 17: an ordinary file opens without that request); it also checks the signature.
 */
export async function mountFile(
  client: CoreClient,
  path: VfsPathDto,
  actions: MountFileActions,
): Promise<boolean> {
  if (!mayOpenAsFolder(actions.plugins, path)) return false;
  const providers = await client.listMountProviders({ query: { source: formatPathText(path) } });
  const providerId = providers.ok ? providers.value.onEnter[0]?.id : undefined;
  if (providerId === undefined) return false;
  const opened = await client.openMount({ body: { source: path, providerId } });
  if (opened.ok) actions.openFolder(opened.value.root.path);
  else actions.fail(opened.error);
  return true;
}
