import { mkdir, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

/**
 * The desktop app's `fdash.yaml` on its first start: the server's format (brief 13), with the
 * user's home folder as the one root. The user adds roots in this file, as on the server; the
 * file is never rewritten once it exists (`wx`).
 */
export async function ensureDesktopConfig(file: string, home: string): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  const text = [
    "# fdash desktop configuration: the same format as the server's fdash.yaml (see the README).",
    "# Roots are the folders fdash shows. The default is your home folder; add more like this:",
    "#   - id: media",
    "#     path: /mnt/media",
    "#     writable: false",
    "# Changes take effect after a restart of the app.",
    "version: 1",
    "roots:",
    "  - id: home",
    `    path: ${JSON.stringify(home)}`,
    "",
  ].join("\n");
  try {
    await writeFile(file, text, { flag: "wx" });
  } catch (error) {
    if ((error as { code?: unknown }).code !== "EEXIST") throw error;
  }
}
