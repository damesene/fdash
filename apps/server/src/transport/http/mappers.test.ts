import { JobSchema, RootSchema } from "@fdash/contracts";
import {
  INITIAL_PROGRESS,
  type JobId,
  type ProviderId,
  type RootId,
  type UserId,
  unwrap,
  VfsPath,
} from "@fdash/domain";
import { describe, expect, it } from "vitest";
import { toJobDto, toRootDto } from "./mappers.ts";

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
    const source = unwrap(VfsPath.parseText("media:/a.zip"));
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

describe("toJobDto", () => {
  it("shows which plugin task a job runs, without its input", () => {
    const dto = toJobDto({
      job: {
        id: "job-1" as JobId,
        kind: "pluginTask",
        status: "queued",
        ownerId: "owner" as UserId,
        label: "Checksums",
        task: { pluginId: "checksums", taskName: "verify", input: { secret: "x" } },
        progress: INITIAL_PROGRESS,
        createdAt: 1,
        attempt: 1,
      },
    });
    expect(dto.task).toEqual({ pluginId: "checksums", taskName: "verify" });
    expect(JobSchema.parse(dto).task).toEqual({ pluginId: "checksums", taskName: "verify" });
  });
});
