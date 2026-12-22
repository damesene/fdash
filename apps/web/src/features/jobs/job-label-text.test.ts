import type { JobLabelDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { createI18n } from "../../i18n/i18n.ts";
import { jobLabelTexts, jobName } from "./job-label-text.ts";

const { t } = createI18n();
const dst = { rootId: "work", segments: ["dst"] };

describe("job labels in English", () => {
  it.each<[JobLabelDto, string, string]>([
    [
      { kind: "copy", items: { names: ["a.txt"], count: 1 }, target: dst },
      "Copy · a.txt",
      'Copy "a.txt" to /work/dst',
    ],
    [
      { kind: "copy", items: { names: ["a.txt", "b.txt"], count: 2 }, target: dst },
      "Copy · a.txt, b.txt",
      "Copy 2 items to /work/dst",
    ],
    [{ kind: "copy", items: { names: ["a", "b"], count: 12 } }, "Copy · 12 items", "Copy · 12 items"],
    [{ kind: "move", items: { names: ["Movies"], count: 1 } }, "Move · Movies", "Move · Movies"],
    [{ kind: "delete", items: { names: ["a", "b"], count: 3 } }, "Delete · 3 items", "Delete 3 items"],
    [{ kind: "delete", items: { names: [], count: 1 } }, "Delete · 1 item", "Delete 1 item"],
    [
      { kind: "rename", items: { names: ["a.txt"], count: 1 }, newName: "b.txt" },
      "Rename · a.txt",
      'Rename "a.txt" to "b.txt"',
    ],
    [
      { kind: "newFolder", items: { names: ["x"], count: 1 }, target: dst },
      "New folder · x",
      'Create folder "x"',
    ],
    [
      { kind: "newFolder", items: { names: ["x", "y"], count: 4 }, target: dst },
      "New folder · 4 items",
      "Create 4 folders in /work/dst",
    ],
    [
      { kind: "plugin", pluginId: "archive-zip", title: "Unpack backup.zip" },
      "Unpack backup.zip",
      "Unpack backup.zip",
    ],
    [
      {
        kind: "plugin",
        pluginId: "checksum",
        title: "SHA-256 checksums",
        items: { names: ["a", "b"], count: 2 },
      },
      "SHA-256 checksums · a, b",
      "SHA-256 checksums · a, b",
    ],
    [{ kind: "text", text: "Copy 2 item(s)" }, "Copy 2 item(s)", "Copy 2 item(s)"],
  ])("%j reads %s, in full %s", (label, short, long) => {
    expect(jobLabelTexts(t, label)).toEqual({ short, long });
    expect(jobName(t, label)).toBe(long);
  });
});
