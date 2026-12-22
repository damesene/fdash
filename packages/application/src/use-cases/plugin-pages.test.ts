import { OWNER_IDENTITY, unwrap, VfsPath } from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import { RootResolver } from "../mounts/root-resolver.ts";
import { PluginManager } from "../plugins/plugin-manager.ts";
import type { PluginManifestInfo } from "../plugins/plugin-manifest.ts";
import { FakeClock } from "../testing/fake-clock.ts";
import { FixedAccessPolicy } from "../testing/fixed-access-policy.ts";
import { InMemoryRootRegistry } from "../testing/in-memory-root-registry.ts";
import { InMemoryVfs } from "../testing/in-memory-vfs.ts";
import {
  discovered,
  InMemoryPluginDiscovery,
  InMemoryPluginStateRepository,
  testPluginManifest,
} from "../testing/plugin-fakes.ts";
import { FakeUrlSigner, InMemoryPluginAssetReader } from "../testing/plugin-page-fakes.ts";
import { RecordingEventPublisher } from "../testing/recording-event-publisher.ts";
import { RecordingLogger } from "../testing/recording-logger.ts";
import { decodeUtf8 } from "../testing/utf8.ts";
import { CreateFileUrl, FILE_URL_SECONDS, ReadContentByCapability, ReadPluginAsset } from "./plugin-pages.ts";

const p = (text: string) => unwrap(VfsPath.parseText(text));

function viewerPlugin(id: string, fs: "none" | "read"): PluginManifestInfo {
  const base = testPluginManifest(id);
  return {
    ...base,
    entry: { runtime: "js" },
    permissions: { fs, network: [] },
    contributes: {
      ...base.contributes,
      viewers: [
        {
          id: `${id}.view`,
          title: "View",
          page: "dist/ui/index.html",
          fileTypes: [],
          extensions: [".txt"],
          mimeTypes: [],
          mobile: true,
        },
      ],
    },
  };
}

async function setup() {
  const clock = new FakeClock();
  const plugins = new PluginManager({
    discovery: new InMemoryPluginDiscovery([
      discovered(viewerPlugin("text", "read")),
      discovered(viewerPlugin("blind", "none")),
      discovered(testPluginManifest("pageless")),
    ]),
    state: new InMemoryPluginStateRepository(),
    events: new RecordingEventPublisher(),
    logger: new RecordingLogger(),
    offer: { sdkVersions: ["0.1.0"], capabilities: [] },
  });
  unwrap(await plugins.load());
  const media = new InMemoryVfs({ rootId: "media" as never, clock })
    .seedFile("/docs/a.txt", "hello world")
    .seedDir("/docs/sub");
  const roots = new InMemoryRootRegistry([media]);
  const deps = {
    plugins,
    clock,
    access: new FixedAccessPolicy("allow"),
    resolver: new RootResolver({ registry: roots, clock, idleGraceMs: 1000 }),
    pluginAssets: new InMemoryPluginAssetReader()
      .seed("/plugins/text", "dist/ui/index.html", "<p>page</p>")
      .seed("/plugins/text", "dist/ui/app.js", "run()")
      .seed("/plugins/text", "assets/logo.svg", "<svg/>")
      .seed("/plugins/text", "dist/server.js", "secret()")
      .seed("/plugins/text", "manifest.json", "{}"),
    urlSigner: new FakeUrlSigner(),
  };
  return { deps, clock, plugins };
}

async function text(source: AsyncIterable<Uint8Array>): Promise<string> {
  const parts: Uint8Array[] = [];
  for await (const part of source) parts.push(part);
  return decodeUtf8(new Uint8Array(parts.flatMap((part) => [...part])));
}

describe("plugin pages", () => {
  it("serves files below a page's folder and assets, of the current version only", async () => {
    const { deps } = await setup();
    const read = new ReadPluginAsset(deps);
    const asset = (version: string, file: string) => read.execute(OWNER_IDENTITY, "text", version, file);
    expect(await text(unwrap(await asset("1.0.0", "dist/ui/app.js")).data)).toBe("run()");
    expect((await asset("1.0.0", "assets/logo.svg")).ok).toBe(true);
    for (const outside of ["dist/server.js", "manifest.json", "dist/ui/../server.js", "dist/ui//app.js"]) {
      expect(await asset("1.0.0", outside)).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
    }
    expect(await asset("0.9.0", "dist/ui/app.js")).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
    expect(await read.execute(OWNER_IDENTITY, "pageless", "1.0.0", "assets/x.js")).toMatchObject({
      ok: false,
      error: { code: "NOT_FOUND" },
    });
  });

  it("serves nothing of a disabled plugin", async () => {
    const { deps, plugins } = await setup();
    unwrap(await plugins.disable("text"));
    const result = await new ReadPluginAsset(deps).execute(OWNER_IDENTITY, "text", "1.0.0", "dist/ui/app.js");
    expect(result).toMatchObject({ ok: false, error: { code: "NOT_FOUND" } });
  });

  it("gives a file URL that reads the file until it expires", async () => {
    const { deps, clock } = await setup();
    const grant = unwrap(
      await new CreateFileUrl(deps).execute(OWNER_IDENTITY, "text", p("/media/docs/a.txt")),
    );
    expect(grant.expiresInSeconds).toBe(FILE_URL_SECONDS);
    const read = new ReadContentByCapability(deps);
    const content = unwrap(await read.execute(grant.token));
    expect(await text(content.data)).toBe("hello world");
    const ranged = unwrap(
      await read.execute(grant.token, () => ({ ok: true, value: { start: 6, end: 11 } })),
    );
    expect(await text(ranged.data)).toBe("world");
    clock.advance(FILE_URL_SECONDS * 1000);
    expect(await read.execute(grant.token)).toMatchObject({
      ok: false,
      error: { code: "PERMISSION_DENIED" },
    });
  });

  it("refuses file URLs to plugins without file access, and for folders", async () => {
    const { deps } = await setup();
    const create = new CreateFileUrl(deps);
    expect(await create.execute(OWNER_IDENTITY, "blind", p("/media/docs/a.txt"))).toMatchObject({
      ok: false,
      error: { code: "PERMISSION_DENIED" },
    });
    expect(await create.execute(OWNER_IDENTITY, "text", p("/media/docs/sub"))).toMatchObject({
      ok: false,
      error: { code: "VALIDATION_ERROR" },
    });
    expect(await create.execute(OWNER_IDENTITY, "text", p("/media/docs/none.txt"))).toMatchObject({
      ok: false,
      error: { code: "NOT_FOUND" },
    });
  });

  it("refuses tokens it did not sign, changed tokens and tokens of a disabled plugin", async () => {
    const { deps, plugins } = await setup();
    const grant = unwrap(
      await new CreateFileUrl(deps).execute(OWNER_IDENTITY, "text", p("/media/docs/a.txt")),
    );
    const read = new ReadContentByCapability(deps);
    const foreign = new FakeUrlSigner("other").sign(new FakeUrlSigner().verify(grant.token) ?? "");
    const changed = `${grant.token.slice(0, 4)}00${grant.token.slice(6)}`;
    for (const token of [foreign, changed, "nonsense.test", ""]) {
      expect(await read.execute(token)).toMatchObject({ ok: false, error: { code: "PERMISSION_DENIED" } });
    }
    unwrap(await plugins.disable("text"));
    expect(await read.execute(grant.token)).toMatchObject({
      ok: false,
      error: { code: "PERMISSION_DENIED" },
    });
  });
});
