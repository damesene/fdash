import type { JobLabelDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { jobLabelLong, jobLabelShort, type Translate } from "./job-label.ts";

/** The English words of `apps/web` for these keys, with i18next's plural rule for `count`. */
const WORDS: Readonly<Record<string, string>> = {
  "jobLabel.items_one": "{{count}} item",
  "jobLabel.items_other": "{{count}} items",
  "jobLabel.quoted": '"{{name}}"',
  "jobLabel.short.copy": "Copy · {{what}}",
  "jobLabel.short.move": "Move · {{what}}",
  "jobLabel.short.delete": "Delete · {{what}}",
  "jobLabel.short.rename": "Rename · {{what}}",
  "jobLabel.short.newFolder": "New folder · {{what}}",
  "jobLabel.short.upload": "Upload · {{what}}",
  "jobLabel.short.download": "Download · {{what}}",
  "jobLabel.short.plugin": "{{title}} · {{what}}",
  "jobLabel.long.copy": "Copy {{what}} to {{target}}",
  "jobLabel.long.move": "Move {{what}} to {{target}}",
  "jobLabel.long.delete": "Delete {{what}}",
  "jobLabel.long.rename": 'Rename {{what}} to "{{newName}}"',
  "jobLabel.long.newFolder_one": "Create folder {{what}}",
  "jobLabel.long.newFolder_other": "Create {{count}} folders in {{target}}",
  "jobLabel.long.upload": "Upload {{what}} to {{target}}",
  "jobLabel.long.download": "Download {{what}} as {{fileName}}",
};

const translate: Translate = (key, values = {}) => {
  const count = values.count;
  const plural = typeof count === "number" ? `${key}_${count === 1 ? "one" : "other"}` : key;
  const text = WORDS[plural] ?? WORDS[key];
  if (text === undefined) throw new Error(`No words for ${key}`);
  return text.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(values[name]));
};

const dst = { rootId: "work", segments: ["dst"] };
const items = (names: (string | { bytes: string })[], count = names.length) => ({ names, count });

describe("job labels in words", () => {
  it.each<[JobLabelDto, string, string]>([
    [{ kind: "copy", items: items(["a.txt"]), target: dst }, "Copy · a.txt", 'Copy "a.txt" to /work/dst'],
    [
      { kind: "copy", items: items(["a.txt", "b.txt"]), target: dst },
      "Copy · a.txt, b.txt",
      "Copy 2 items to /work/dst",
    ],
    [
      { kind: "copy", items: items(["a", "b"], 12), target: dst },
      "Copy · 12 items",
      "Copy 12 items to /work/dst",
    ],
    [{ kind: "move", items: items(["Movies"]), target: dst }, "Move · Movies", 'Move "Movies" to /work/dst'],
    [{ kind: "delete", items: items(["a.txt"]) }, "Delete · a.txt", 'Delete "a.txt"'],
    [{ kind: "delete", items: items(["a", "b"], 3) }, "Delete · 3 items", "Delete 3 items"],
    [
      { kind: "rename", items: items(["a.txt"]), newName: "b.txt" },
      "Rename · a.txt",
      'Rename "a.txt" to "b.txt"',
    ],
    [{ kind: "newFolder", items: items(["new"]), target: dst }, "New folder · new", 'Create folder "new"'],
    [
      { kind: "upload", items: items(["a.txt"]), target: dst },
      "Upload · a.txt",
      'Upload "a.txt" to /work/dst',
    ],
    [
      { kind: "upload", items: items(["a.txt", "b.txt"], 12), target: dst },
      "Upload · 12 items",
      "Upload 12 items to /work/dst",
    ],
    [
      { kind: "upload", items: items(["photos"]), target: dst },
      "Upload · photos",
      'Upload "photos" to /work/dst',
    ],
    [
      { kind: "download", items: items(["photos"]), fileName: "photos.zip" },
      "Download · photos.zip",
      'Download "photos" as photos.zip',
    ],
    [
      { kind: "download", items: items(["a.jpg", "b.jpg"], 2), fileName: "trip.zip" },
      "Download · trip.zip",
      "Download 2 items as trip.zip",
    ],
    [
      { kind: "newFolder", items: items(["a", "b"], 3), target: dst },
      "New folder · 3 items",
      "Create 3 folders in /work/dst",
    ],
    [
      {
        kind: "plugin",
        pluginId: "archive-zip",
        commandId: "archive-zip.unpack",
        title: "Unpack backup.zip",
      },
      "Unpack backup.zip",
      "Unpack backup.zip",
    ],
    [
      { kind: "plugin", pluginId: "checksum", title: "SHA-256 checksums", items: items(["a.txt"]) },
      "SHA-256 checksums · a.txt",
      "SHA-256 checksums · a.txt",
    ],
    [
      { kind: "text", text: 'Copy "a.txt" to /work/dst' },
      'Copy "a.txt" to /work/dst',
      'Copy "a.txt" to /work/dst',
    ],
  ])("%j reads %s, in full %s", (label, short, long) => {
    expect(jobLabelShort(label, translate)).toBe(short);
    expect(jobLabelLong(label, translate)).toBe(long);
  });

  it("say a waiting clipboard draft (no target yet) the short way in full too", () => {
    const cut: JobLabelDto = { kind: "move", items: items(["b.txt"]) };
    expect(jobLabelShort(cut, translate)).toBe("Move · b.txt");
    expect(jobLabelLong(cut, translate)).toBe("Move · b.txt");
    expect(jobLabelLong({ kind: "copy", items: items(["a", "b"], 2) }, translate)).toBe("Copy · a, b");
  });

  it("use the singular for one item without a name (a root) and keep long names whole", () => {
    expect(jobLabelShort({ kind: "delete", items: items([], 1) }, translate)).toBe("Delete · 1 item");
    expect(jobLabelLong({ kind: "delete", items: items([], 1) }, translate)).toBe("Delete 1 item");
    const long = "x".repeat(240);
    expect(jobLabelShort({ kind: "copy", items: items([long]) }, translate)).toBe(`Copy · ${long}`);
    expect(jobLabelLong({ kind: "copy", items: items([long]), target: dst }, translate)).toBe(
      `Copy "${long}" to /work/dst`,
    );
  });

  it("show names that are not UTF-8 with their bytes escaped, and paths in their text form", () => {
    const label: JobLabelDto = {
      kind: "move",
      items: items([{ bytes: "Yv8=" }]),
      target: { rootId: "work", segments: ["a b", "c:d"] },
    };
    expect(jobLabelShort(label, translate)).toBe("Move · b\\xFF");
    expect(jobLabelLong(label, translate)).toBe('Move "b\\xFF" to /work/a b/c%3Ad');
  });
});
