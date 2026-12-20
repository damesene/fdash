/**
 * Names a local filesystem cannot store. Domain names may contain any character except NUL
 * (`EntryName`); this adapter rejects what the platform forbids, so a name is never joined into an
 * OS path unchecked (brief 5, path model).
 */
const WINDOWS_FORBIDDEN = new Set([0x3c, 0x3e, 0x3a, 0x22, 0x2f, 0x5c, 0x7c, 0x3f, 0x2a]);
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\..*)?$/i;

/** Longest name in bytes most local filesystems store (ext4, XFS, Btrfs, APFS, NTFS in UTF-16 units). */
const MAX_NAME_BYTES = 255;

/** Why `bytes` cannot be a name on `platform`, or `undefined` when it can. */
export function platformNameProblem(bytes: Uint8Array, platform: NodeJS.Platform): string | undefined {
  if (bytes.length > MAX_NAME_BYTES) {
    return `longer than ${MAX_NAME_BYTES} bytes`;
  }
  if (platform !== "win32") {
    return bytes.includes(0x2f) ? "contains '/'" : undefined;
  }
  for (const byte of bytes) {
    if (byte < 0x20 || WINDOWS_FORBIDDEN.has(byte)) {
      return `contains '${String.fromCharCode(byte)}', which Windows does not allow`;
    }
  }
  const text = Buffer.from(bytes).toString("utf8");
  if (WINDOWS_RESERVED.test(text)) {
    return "is a reserved name on Windows";
  }
  if (text.endsWith(".") || text.endsWith(" ")) {
    return "ends with a dot or a space, which Windows does not allow";
  }
  return undefined;
}
