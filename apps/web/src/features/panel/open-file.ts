import { formatPathText, type VfsPathDto } from "@fdash/contracts";
import type { CoreClient, CoreClientError } from "@fdash/web-core";

/** What opening a file leads to. */
export interface OpenFileActions {
  /** No plugin opens it as a folder: the browser downloads it. */
  readonly download: (url: string) => void;
  /** A plugin opened it (an archive): show its root. */
  readonly openFolder: (root: VfsPathDto) => void;
  readonly fail: (error: CoreClientError) => void;
}

/**
 * Enter on a file (brief 8.12): a file a VFS provider opens on Enter (a `.zip`) is mounted and its
 * root shown; any other file is downloaded. Asking the core costs one small request; without
 * enabled providers it answers with nothing to open.
 */
export async function openFileOrMount(
  client: CoreClient,
  path: VfsPathDto,
  actions: OpenFileActions,
): Promise<void> {
  const text = formatPathText(path);
  const providers = await client.listMountProviders(text);
  const providerId = providers.ok ? providers.value.onEnter[0]?.id : undefined;
  if (providerId === undefined) {
    actions.download(client.contentUrl(text, "attachment"));
    return;
  }
  const opened = await client.openMount(path, providerId);
  if (opened.ok) actions.openFolder(opened.value.root.path);
  else actions.fail(opened.error);
}
