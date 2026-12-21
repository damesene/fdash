import { EntrySchema, JobSchema, RootSchema } from "@fdash/contracts";
import {
  type Entry,
  INITIAL_PROGRESS,
  type JobId,
  type ProviderId,
  type RootId,
  type UserId,
  unwrap,
  VfsPath,
} from "@fdash/domain";
import { describe, expect, it } from "vitest";
import { toEntryDto, toJobDto, toRootDto } from "./mappers.ts";

const capabilities = {
  writable: false,
  caseSensitive: true,
  supportsSymlinks: false,
  supportsPosixPermissions: false,
};

describe("toRootDto", () => {
  it("maps a configured root to its root directory", () => {
    expect(toRootDto({ path: VfsPath.root("media" as RootId), label: "Media", capabilities })).toEqual({
      path: { rootId: "media", segments: [] },
      label: "Media",
      capabilities,
    });
  });

  it("maps a mounted root with its source path and provider, valid against the contract", () => {
    const source = unwrap(VfsPath.parseText("/media/a.zip"));
    const root = unwrap(VfsPath.mountRoot({ source, providerId: "acme-zip.zip" as ProviderId }));
    const dto = toRootDto({ path: root, label: "a.zip", capabilities });
    expect(dto.path).toEqual({
      rootId: "media",
      mount: { source: { rootId: "media", segments: ["a.zip"] }, providerId: "acme-zip.zip" },
      segments: [],
    });
    expect(RootSchema.safeParse(dto).success).toBe(true);
  });
});

describe("toEntryDto", () => {
  it("passes the child count of a folder through and leaves it out when unknown", () => {
    const path = unwrap(VfsPath.parseText("/media/Movies"));
    const name = path.name;
    if (name === undefined) throw new Error("A child path has a name");
    const folder: Entry = { path, name, kind: "directory", mtimeMs: 0, isHidden: false };
    const counted = toEntryDto({ ...folder, childCount: 4 });
    expect(counted.childCount).toBe(4);
    expect(EntrySchema.safeParse(counted).success).toBe(true);
    expect(toEntryDto(folder)).not.toHaveProperty("childCount");
  });
});

describe("toJobDto", () => {
  it("shows which plugin task a job runs, without its input", () => {
    const dto = toJobDto({
      job: {
        id: "job-1" as JobId,
        kind: "pluginTask",
        status: "queued",
        ownerId: "owner" as UserId,
        label: "Checksums",
        task: { pluginId: "checksums", taskName: "verify", input: { secret: "x" }, pluginVersion: "2.0.0" },
        progress: INITIAL_PROGRESS,
        createdAt: 1,
        attempt: 1,
      },
    });
    const task = { pluginId: "checksums", taskName: "verify", pluginVersion: "2.0.0" };
    expect(dto.task).toEqual(task);
    expect(JobSchema.parse(dto).task).toEqual(task);
  });
});
