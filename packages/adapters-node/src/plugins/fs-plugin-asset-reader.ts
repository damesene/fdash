import { open, realpath, stat } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import type { ByteSource, PluginAsset, PluginAssetReader } from "@fdash-app/application";
import { type DomainError, domainError, err, ok, type Result } from "@fdash-app/domain";

const READ_CHUNK = 256 * 1024;

/**
 * Reads files of plugin pages from the plugin folder (brief 8.7). The file must resolve, links
 * followed, to a regular file inside the plugin folder; anything else is `NOT_FOUND`, so a link in
 * a package never exposes another file. Read lazily: nothing stays open until the body is read.
 */
export class FsPluginAssetReader implements PluginAssetReader {
  async read(location: string, file: readonly string[]): Promise<Result<PluginAsset, DomainError>> {
    const missing = err(domainError("NOT_FOUND", "No such plugin file", { file: file.join("/") }));
    let real: string;
    let base: string;
    try {
      [real, base] = await Promise.all([realpath(join(location, ...file)), realpath(location)]);
    } catch {
      return missing;
    }
    const inside = relative(base, real);
    if (inside === "" || inside.startsWith(`..${sep}`) || inside === "..") return missing;
    try {
      const info = await stat(real);
      if (!info.isFile()) return missing;
      return ok({ size: info.size, mtimeMs: info.mtimeMs, data: readFile(real, info.size) });
    } catch {
      return missing;
    }
  }
}

/** The first `size` bytes of the file (the size announced to the client). */
async function* readFile(path: string, size: number): ByteSource {
  const handle = await open(path, "r");
  try {
    let position = 0;
    while (position < size) {
      const buffer = new Uint8Array(Math.min(READ_CHUNK, size - position));
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, position);
      if (bytesRead === 0) return;
      position += bytesRead;
      yield buffer.subarray(0, bytesRead);
    }
  } finally {
    await handle.close();
  }
}
