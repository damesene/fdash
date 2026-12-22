import { JobLabelSchema, MAX_JOB_LABEL_NAMES } from "@fdash-app/contracts";
import {
  type EntryName,
  entryNameFromBytes,
  type JobLabel,
  MAX_LABEL_NAMES,
  unwrap,
  VfsPath,
} from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import { labelFromDto, labelToDto } from "./job-label-dto.ts";

const p = (text: string) => unwrap(VfsPath.parseText(text));
const byteName = unwrap(entryNameFromBytes(new Uint8Array([0x62, 0xff])));
const name = (text: string) => text as EntryName;

const labels: JobLabel[] = [
  { kind: "copy", items: { names: [name("a.txt")], count: 1 } },
  { kind: "move", items: { names: [name("a"), byteName], count: 12 }, target: p("/work/dst") },
  { kind: "delete", items: { names: [], count: 3 } },
  { kind: "rename", items: { names: [name("a.txt")], count: 1 }, newName: byteName },
  { kind: "newFolder", items: { names: [name("x")], count: 1 }, target: p("/work") },
  { kind: "plugin", pluginId: "archive-zip", commandId: "archive-zip.unpack", title: "Unpack backup.zip" },
  { kind: "plugin", pluginId: "checksum", title: "SHA-256", items: { names: [name("a")], count: 1 } },
  { kind: "text", text: 'Copy "a.txt" to /work/dst' },
];

describe("job labels on the wire", () => {
  it("carry as many names in the contract as in the domain", () => {
    expect(MAX_JOB_LABEL_NAMES).toBe(MAX_LABEL_NAMES);
  });

  it.each(labels)("round-trip the label $kind through the contract unchanged", (label) => {
    const dto = labelToDto(label);
    expect(JobLabelSchema.parse(JSON.parse(JSON.stringify(dto)))).toEqual(dto);
    expect(unwrap(labelFromDto(dto))).toEqual(label);
  });

  it("refuse more names than items and invalid names", () => {
    expect(labelFromDto({ kind: "delete", items: { names: ["a", "b"], count: 1 } }).ok).toBe(false);
    expect(labelFromDto({ kind: "delete", items: { names: [""], count: 1 } }).ok).toBe(false);
  });
});
