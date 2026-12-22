import { unwrap, VfsPath } from "@fdash-app/domain";

/** A path from its text form (`/media/a/b`) for tests; throws on an invalid path. */
export function testPath(text: string): VfsPath {
  return unwrap(VfsPath.parseText(text));
}
