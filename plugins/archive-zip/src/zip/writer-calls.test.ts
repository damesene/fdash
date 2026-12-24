import { describe, expect, it } from "vitest";
import { ZipWriter } from "./writer.ts";

const t = (val: string) => ({ tag: "text", val }) as const;
const MTIME = Date.UTC(2025, 5, 1, 12, 30, 44);

describe("ZipWriter", () => {
  it("refuses overlapping calls and use after finish", async () => {
    let release = (): void => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const writer = new ZipWriter(() => gate);
    const first = writer.addDirectory([t("a")], MTIME);
    await expect(writer.addDirectory([t("b")], MTIME)).rejects.toThrow("ZipWriter calls must not overlap");
    release();
    await first;
    await writer.finish();
    await expect(writer.addDirectory([t("c")], MTIME)).rejects.toThrow("ZipWriter is finished");
  });
});
