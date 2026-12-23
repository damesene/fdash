import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createTempDir } from "../test-support/temp-dir.ts";
import { desktopConfigText, ensureDesktopConfig } from "./desktop-config.ts";

const dirs: { remove(): void }[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) dir.remove();
});

/** The home root's path as YAML reads the double-quoted scalar (a JSON string is one). */
function homePath(text: string): unknown {
  const line = text.split("\n").find((candidate) => candidate.startsWith("    path: "));
  return JSON.parse(line?.slice("    path: ".length) ?? "null");
}

describe("desktop configuration", () => {
  it("keeps a Windows home folder exactly, backslashes and quotes included (W9)", () => {
    const home = 'C:\\Users\\Jürgen "J" O\'Brien';
    const text = desktopConfigText(home, "win32");
    expect(homePath(text)).toBe(home);
    expect(text).toContain("#     path: 'D:\\Media'");
    expect(text).toContain("single quotes");
  });

  it("shows a POSIX example elsewhere", () => {
    const text = desktopConfigText("/home/ann", "linux");
    expect(homePath(text)).toBe("/home/ann");
    expect(text).toContain("#     path: /mnt/media");
    expect(text).not.toContain("single quotes");
  });

  it("writes the file once and never replaces it", async () => {
    const dir = createTempDir("desktop-config");
    dirs.push(dir);
    const file = join(dir.path, "core", "fdash.yaml");
    await ensureDesktopConfig(file, "/home/ann", "linux");
    expect(await readFile(file, "utf8")).toBe(desktopConfigText("/home/ann", "linux"));
    await writeFile(file, "edited\n");
    await ensureDesktopConfig(file, "/home/ann", "linux");
    expect(await readFile(file, "utf8")).toBe("edited\n");
  });
});
