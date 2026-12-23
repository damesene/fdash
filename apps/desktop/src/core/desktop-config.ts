import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

/**
 * The desktop app's `fdash.yaml` on its first start: the server's format (brief 13), with the
 * user's home folder as the one root. The user adds roots in this file, as on the server; the
 * file is never rewritten once it exists (`wx`).
 */
export async function ensureDesktopConfig(
  file: string,
  home: string,
  platform: NodeJS.Platform = process.platform,
): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  try {
    await writeFile(file, desktopConfigText(home, platform), { flag: "wx" });
  } catch (error) {
    if ((error as { code?: unknown }).code !== "EEXIST") throw error;
  }
}

/**
 * The text of the first `fdash.yaml`. The home folder is a JSON string, which is also a YAML
 * double-quoted scalar: backslashes, quotes and any other character of a Windows path survive (W9).
 * The example is in the platform's own path form; on Windows it says how to write backslashes.
 */
export function desktopConfigText(home: string, platform: NodeJS.Platform): string {
  const windows = platform === "win32";
  return [
    "# fdash desktop configuration: the same format as the server's fdash.yaml (see the README).",
    "# Roots are the folders fdash shows. The default is your home folder; add more like this:",
    "#   - id: media",
    windows ? "#     path: 'D:\\Media'" : "#     path: /mnt/media",
    "#     writable: false",
    ...(windows
      ? ["# Write Windows paths in single quotes ('D:\\Media') or with forward slashes (D:/Media)."]
      : []),
    "# Changes take effect after a restart of the app.",
    "version: 1",
    "roots:",
    "  - id: home",
    `    path: ${JSON.stringify(home)}`,
    "",
  ].join("\n");
}
