import { formatPathText, type VfsPathDto } from "@fdash-app/contracts";
import type { CoreClient, CoreClientError } from "@fdash-app/web-core";

/** What mounting a file leads to. */
export interface MountFileActions {
  /** A plugin opened it (an archive): show its root. */
  readonly openFolder: (root: VfsPathDto) => void;
  readonly fail: (error: CoreClientError) => void;
}

/** The Download command: the browser downloads the file, an archive too, never mounting it. */
export function downloadFile(client: CoreClient, path: VfsPathDto, download: (url: string) => void): void {
  download(client.contentUrl(formatPathText(path), "attachment"));
}

/**
 * Tap or Enter on a file (brief 8.12, web-core `openFile`): a file a VFS provider opens on Enter
 * (a `.zip`) is mounted and its root shown; resolves to `false` when no provider opens it (the
 * file then opens in a viewer). Asking the core costs one small request; without enabled
 * providers it answers with nothing to open.
 */
export async function mountFile(
  client: CoreClient,
  path: VfsPathDto,
  actions: MountFileActions,
): Promise<boolean> {
  const providers = await client.listMountProviders(formatPathText(path));
  const providerId = providers.ok ? providers.value.onEnter[0]?.id : undefined;
  if (providerId === undefined) return false;
  const opened = await client.openMount(path, providerId);
  if (opened.ok) actions.openFolder(opened.value.root.path);
  else actions.fail(opened.error);
  return true;
}
