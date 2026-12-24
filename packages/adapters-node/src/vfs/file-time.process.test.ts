import { execFileSync } from "node:child_process";
import { statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { testPath as p } from "@fdash-app/application/testing";
import { unwrap, VfsPath } from "@fdash-app/domain";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { windowsSystemTool } from "../process/windows-system-tool.ts";
import { FILE_CALLS } from "../test-support/file-calls.ts";
import { createTempDir, type TempDir } from "../test-support/temp-dir.ts";
import { LocalVfsProvider } from "./local-vfs-provider.ts";

const WINDOWS = process.platform === "win32";

/** Sets a time in steps of 100 ns, which Node cannot: it takes seconds as a floating point number. */
function setTime(file: string, seconds: number, ticks: number): void {
  if (!WINDOWS) {
    execFileSync("touch", ["-d", `@${seconds}.${String(ticks).padStart(7, "0")}`, file]);
    return;
  }
  const powershell = windowsSystemTool("WindowsPowerShell", "v1.0", "powershell.exe");
  const time = `[datetime]::new(621355968000000000 + ${seconds}0000000 + ${ticks}, 'Utc')`;
  const script = `[IO.File]::SetLastWriteTimeUtc('${file.replaceAll("'", "''")}', ${time})`;
  execFileSync(powershell, ["-NoProfile", "-NonInteractive", "-Command", script]);
}

describe.each(FILE_CALLS)("the time of a file ($calls calls)", ({ fs }) => {
  let temp: TempDir;
  let vfs: LocalVfsProvider;

  beforeEach(() => {
    temp = createTempDir("file-time");
    vfs = new LocalVfsProvider({
      root: VfsPath.root(p("/media").rootId),
      osPath: temp.path,
      capabilities: {
        writable: true,
        caseSensitive: !WINDOWS,
        supportsSymlinks: true,
        supportsPosixPermissions: !WINDOWS,
      },
      fs: fs(),
    });
  });

  afterEach(() => temp.remove());

  // Just below a millisecond, where a floating point number of milliseconds is already the next one.
  it.each([
    { seconds: 1_700_000_000, ticks: 1_239_999, ms: 1_700_000_000_123 },
    { seconds: 1_600_000_000, ticks: 9_999_999, ms: 1_600_000_000_999 },
    // Node reads times before 1970 wrongly on Windows.
    ...(WINDOWS ? [] : [{ seconds: -1_700_000_000, ticks: 1_239_999, ms: -1_700_000_000_124 }]),
  ])("is the same however it is asked: $seconds s and $ticks ticks", async ({ seconds, ticks, ms }) => {
    const file = join(temp.path, "a");
    writeFileSync(file, "content");
    setTime(file, seconds, ticks);
    expect(Number(statSync(file, { bigint: true }).mtimeNs % 1_000_000n)).not.toBe(0);
    const listed = unwrap(await vfs.list(vfs.root)).entries[0];
    const opened = unwrap(await vfs.read(p("/media/a"), undefined, { now: true })).opened;
    const stat = unwrap(await vfs.stat(p("/media/a")));
    expect([listed?.mtimeMs, stat.mtimeMs, opened?.mtimeMs]).toEqual([ms, ms, ms]);
  });

  it.each([
    1_700_000_000_001,
    1_700_000_000_123,
    1_700_000_000_000,
    ...(WINDOWS ? [] : [-1, -1_500, -86_400_000, -1_234_567_891]),
  ])("is kept by a copy: %d ms", async (mtimeMs) => {
    async function* data() {
      yield Buffer.from("content");
    }
    unwrap(await vfs.write(p("/media/b"), data(), { overwrite: false, mtimeMs }));
    expect(unwrap(await vfs.stat(p("/media/b"))).mtimeMs).toBe(mtimeMs);
  });
});
