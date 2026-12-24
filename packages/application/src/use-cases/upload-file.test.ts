import { domainError, err, OWNER_IDENTITY, ok, parseEntryName, unwrap } from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import { RootResolver } from "../mounts/root-resolver.ts";
import type { AccessPolicy } from "../ports/access-policy.ts";
import type { ByteSource } from "../ports/vfs-provider.ts";
import { FakeClock } from "../testing/fake-clock.ts";
import { FixedAccessPolicy } from "../testing/fixed-access-policy.ts";
import { InMemoryRootRegistry } from "../testing/in-memory-root-registry.ts";
import { InMemoryUserSettingsRepository } from "../testing/in-memory-settings-repositories.ts";
import { InMemoryUserDataStore } from "../testing/in-memory-user-data-store.ts";
import { InMemoryVfs } from "../testing/in-memory-vfs.ts";
import { jobTestDeps } from "../testing/job-test-deps.ts";
import { testPath as p } from "../testing/test-path.ts";
import { decodeUtf8, encodeUtf8 } from "../testing/utf8.ts";
import { STALE_UPLOAD_MS } from "./upload-file.ts";
import { createUseCases } from "./use-cases.ts";

const name = (text: string) => unwrap(parseEntryName(text));

async function* bytes(...parts: string[]): ByteSource {
  for (const part of parts) yield encodeUtf8(part);
}

function setup(
  access: AccessPolicy = new FixedAccessPolicy("allow"),
  capabilities: ConstructorParameters<typeof InMemoryVfs>[0]["capabilities"] = {},
  paging: { readonly pageSize?: number } = {},
) {
  const clock = new FakeClock();
  const media = new InMemoryVfs({ rootId: "media" as never, clock, capabilities, ...paging })
    .seedFile("/up/a.txt", "old")
    .seedDir("/up/dir");
  const roots = new InMemoryRootRegistry([media]);
  const deps = {
    ...jobTestDeps(clock),
    roots,
    resolver: new RootResolver({ registry: roots, clock, idleGraceMs: 1000 }),
    access,
    settings: new InMemoryUserSettingsRepository(),
    userData: new InMemoryUserDataStore([]),
    userDataKeys: [],
    limits: { maxWriteFileBytes: 1024, maxUploadBytes: 10 },
  };
  return { media, clock, upload: createUseCases(deps).uploadFile };
}

async function text(vfs: InMemoryVfs, path: string): Promise<string> {
  const source = unwrap(await vfs.read(p(path)));
  const chunks: Uint8Array[] = [];
  for await (const chunk of source) chunks.push(chunk);
  return decodeUtf8(new Uint8Array(chunks.flatMap((chunk) => [...chunk])));
}

const names = async (vfs: InMemoryVfs) =>
  unwrap(await vfs.list(p("/media/up")))
    .entries.map((entry) => entry.name)
    .sort();

describe("UploadFile", () => {
  it("refuses a name the root cannot store before writing anything (G45), as upload jobs do", async () => {
    const { media, upload } = setup(new FixedAccessPolicy("allow"), {
      nameRules: { charset: "windows", requiresUtf8: true, maxLength: 255 },
    });
    const refused = await upload.execute(OWNER_IDENTITY, {
      dir: p("/media/up"),
      name: name("COM0.txt"),
      data: bytes("x"),
      conflict: "fail",
    });
    expect(!refused.ok && refused.error).toMatchObject({
      code: "INVALID_NAME",
      details: { path: "/media/up/COM0.txt", problem: "reservedName", suggestedName: "_COM0.txt" },
    });
    expect(await names(media)).toEqual(["a.txt", "dir"]);
  });

  it("writes a new file and answers its entry", async () => {
    const { media, upload } = setup();
    const entry = unwrap(
      await upload.execute(OWNER_IDENTITY, {
        dir: p("/media/up"),
        name: name("b.txt"),
        data: bytes("he", "llo"),
        conflict: "fail",
      }),
    );
    expect(entry).toMatchObject({ name: "b.txt", size: 5 });
    expect(await text(media, "/media/up/b.txt")).toBe("hello");
  });

  it("handles an existing name as asked: fail, rename or overwrite, never a folder", async () => {
    const { media, upload } = setup();
    const run = (conflict: "fail" | "overwrite" | "rename", target = "a.txt") =>
      upload.execute(OWNER_IDENTITY, {
        dir: p("/media/up"),
        name: name(target),
        data: bytes("new"),
        conflict,
      });
    const failed = await run("fail");
    expect(!failed.ok && failed.error.code).toBe("ALREADY_EXISTS");
    expect(unwrap(await run("rename")).name).toBe("a (2).txt");
    unwrap(await run("overwrite"));
    expect(await text(media, "/media/up/a.txt")).toBe("new");
    const folder = await run("overwrite", "dir");
    expect(!folder.ok && folder.error.code).toBe("ALREADY_EXISTS");
  });

  it("refuses a file over the limit and leaves nothing behind", async () => {
    const { media, upload } = setup();
    const result = await upload.execute(OWNER_IDENTITY, {
      dir: p("/media/up"),
      name: name("big.bin"),
      data: bytes("123456", "789012"),
      conflict: "fail",
    });
    expect(!result.ok && result.error).toMatchObject({
      code: "VALIDATION_ERROR",
      details: { reason: "tooLarge" },
    });
    expect(await names(media)).toEqual(["a.txt", "dir"]);
  });

  it("refuses an announced size over the limit before reading a byte", async () => {
    const { media, upload } = setup();
    let read = false;
    async function* watched(): ByteSource {
      read = true;
      yield encodeUtf8("x");
    }
    const result = await upload.execute(OWNER_IDENTITY, {
      dir: p("/media/up"),
      name: name("big.bin"),
      data: watched(),
      conflict: "fail",
      expectedBytes: 11,
    });
    expect(!result.ok && result.error).toMatchObject({ details: { reason: "tooLarge", maxBytes: 10 } });
    expect(read).toBe(false);
    expect(await names(media)).toEqual(["a.txt", "dir"]);
  });

  it("refuses bytes that run past or end short of the announced size, leaving nothing behind", async () => {
    const { media, upload } = setup();
    for (const parts of [["1234", "56"], ["12"]]) {
      const result = await upload.execute(OWNER_IDENTITY, {
        dir: p("/media/up"),
        name: name("f.bin"),
        data: bytes(...parts),
        conflict: "fail",
        expectedBytes: 4,
      });
      expect(!result.ok && result.error, parts.join()).toMatchObject({
        code: "VALIDATION_ERROR",
        details: { reason: "sizeMismatch", expectedBytes: 4 },
      });
    }
    expect(await names(media)).toEqual(["a.txt", "dir"]);
    unwrap(
      await upload.execute(OWNER_IDENTITY, {
        dir: p("/media/up"),
        name: name("f.bin"),
        data: bytes("12", "34"),
        conflict: "fail",
        expectedBytes: 4,
      }),
    );
    expect(await text(media, "/media/up/f.bin")).toBe("1234");
  });

  it("checks write access for the final name, also a renamed one", async () => {
    const access: AccessPolicy = {
      check: async (_identity, action, resource) =>
        action === "write" && resource.kind === "path" && resource.path.toString().endsWith("(2).txt")
          ? err(domainError("PERMISSION_DENIED", "No"))
          : ok(undefined),
    };
    const { media, upload } = setup(access);
    const result = await upload.execute(OWNER_IDENTITY, {
      dir: p("/media/up"),
      name: name("a.txt"),
      data: bytes("x"),
      conflict: "rename",
    });
    expect(!result.ok && result.error.code).toBe("PERMISSION_DENIED");
    expect(await names(media)).toEqual(["a.txt", "dir"]);
  });

  it("moves a renamed upload to the next free number when its name is taken meanwhile", async () => {
    const { media, upload } = setup();
    async function* racing(): ByteSource {
      yield encodeUtf8("new");
      // Another client creates the numbered name while these bytes are still streaming.
      media.seedFile("/up/a (2).txt", "other");
    }
    const entry = unwrap(
      await upload.execute(OWNER_IDENTITY, {
        dir: p("/media/up"),
        name: name("a.txt"),
        data: racing(),
        conflict: "rename",
      }),
    );
    expect(entry.name).toBe("a (3).txt");
    expect(await text(media, "/media/up/a (3).txt")).toBe("new");
    expect(await text(media, "/media/up/a (2).txt")).toBe("other");
    expect(await names(media)).toEqual(["a (2).txt", "a (3).txt", "a.txt", "dir"]);
  });

  it("removes stale temporary files of cut-off uploads from the folder, nothing else", async () => {
    const { media, upload, clock } = setup();
    const old = clock.now() - STALE_UPLOAD_MS - 1;
    media
      .seedFile("/up/.fdash-upload-crashed", "half", old)
      .seedFile("/up/.fdash-upload-recent", "half")
      .seedFile("/up/.fdash-upload-a.txt", "mine", old)
      .seedDir("/up/.fdash-upload-dir");
    unwrap(
      await upload.execute(OWNER_IDENTITY, {
        dir: p("/media/up"),
        name: name("b.txt"),
        data: bytes("b"),
        conflict: "fail",
      }),
    );
    expect(await names(media)).toEqual([
      ".fdash-upload-a.txt",
      ".fdash-upload-dir",
      ".fdash-upload-recent",
      "a.txt",
      "b.txt",
      "dir",
    ]);
  });

  it("finds a stale temporary file on a later page of the folder's listing", async () => {
    const { media, upload, clock } = setup(undefined, {}, { pageSize: 2 });
    const old = clock.now() - STALE_UPLOAD_MS - 1;
    media.seedFile("/up/.a", "x").seedFile("/up/.b", "x").seedFile("/up/.fdash-upload-crashed", "half", old);
    const request = { dir: p("/media/up"), name: name("b.txt"), data: bytes("b"), conflict: "fail" } as const;
    unwrap(await upload.execute(OWNER_IDENTITY, request));
    expect(media.exists("/up/.fdash-upload-crashed")).toBe(false);
  });
});
