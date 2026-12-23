import { domainError, err, OWNER_IDENTITY, ok, type RootId, unwrap } from "@fdash-app/domain";
import { describe, expect, it } from "vitest";
import { RootResolver } from "../mounts/root-resolver.ts";
import { PluginManager } from "../plugins/plugin-manager.ts";
import type { PluginManifestInfo } from "../plugins/plugin-manifest.ts";
import type { PluginGuestCall } from "../ports/plugin-host-pool.ts";
import { RenditionRenderer } from "../renditions/rendition-renderer.ts";
import { FakeClock } from "../testing/fake-clock.ts";
import { FixedAccessPolicy } from "../testing/fixed-access-policy.ts";
import { InMemoryRenditionCache } from "../testing/in-memory-rendition-cache.ts";
import { InMemoryRootRegistry } from "../testing/in-memory-root-registry.ts";
import { InMemoryVfs } from "../testing/in-memory-vfs.ts";
import {
  discovered,
  InMemoryPluginDiscovery,
  InMemoryPluginStateRepository,
  testPluginManifest,
} from "../testing/plugin-fakes.ts";
import { FakeUrlSigner } from "../testing/plugin-page-fakes.ts";
import { RecordingEventPublisher } from "../testing/recording-event-publisher.ts";
import { RecordingLogger } from "../testing/recording-logger.ts";
import { testPath as p } from "../testing/test-path.ts";
import { GetFileHints } from "./file-hints.ts";
import { ReadRendition } from "./read-rendition.ts";

/** Latin-1 text as bytes: one byte per character. */
const latin1 = (text: string) => Uint8Array.from(text, (char) => char.charCodeAt(0));
const PNG = "\u0089PNG\r\n\u001a\n";
const TRANSPORT_STREAM = latin1(`G${"\u00ff".repeat(187)}G${"\u00ff".repeat(187)}G`);

function typesPlugin(): PluginManifestInfo {
  const manifest = testPluginManifest("file-types", { entry: { runtime: "js" } });
  const type = (
    id: string,
    extensions: string[],
    content: PluginManifestInfo["contributes"]["fileTypes"][number]["content"],
  ) => ({
    id,
    title: id,
    extensions,
    mimeTypes: [],
    icon: "i.svg",
    iconSvg: "<svg/>",
    content,
  });
  return {
    ...manifest,
    contributes: {
      ...manifest.contributes,
      fileTypes: [
        type("image", [".png", ".jpg"], [{ priority: 50, magic: [{ offset: 0, hex: "89504e47" }] }]),
        type(
          "video",
          [".ts"],
          [{ priority: 60, magic: [0, 188, 376].map((offset) => ({ offset, hex: "47" })) }],
        ),
        type("text", [".ts", ".txt"], [{ priority: 10, text: true }]),
      ],
    },
  };
}

function renditionsPlugin(id: string, version: string): PluginManifestInfo {
  const manifest = testPluginManifest(id, { version, capabilities: { requires: [], uses: ["renditions"] } });
  return {
    ...manifest,
    contributes: {
      ...manifest.contributes,
      renditions: [{ id: "image", fileTypes: [], extensions: [".png"] }],
    },
  };
}

type Answer = (call: PluginGuestCall) => unknown;

async function setup(
  answer: Answer = () => rendition(),
  plugins: readonly (PluginManifestInfo | readonly [PluginManifestInfo, "installed"])[] = [
    renditionsPlugin("thumbs", "1.0.0"),
  ],
) {
  const clock = new FakeClock();
  const vfs = new InMemoryVfs({ rootId: "media" as RootId, clock })
    .seedFile("/a.png", latin1(`${PNG}pixels`))
    .seedFile("/clip.ts", TRANSPORT_STREAM)
    .seedFile("/code.ts", "export const a = 1;\n")
    .seedFile("/README", "Read me.\n")
    .seedFile("/photo", latin1(`${PNG}xx`))
    .seedFile("/photo.txt", latin1(`${PNG}\u0000\u0000pixels`))
    .seedFile("/drawing.png", "<svg/>\n")
    .seedFile("/big.png", "x".repeat(40))
    .seedDir("/d");
  const manager = new PluginManager({
    discovery: new InMemoryPluginDiscovery([
      discovered(typesPlugin()),
      ...plugins.map((m) => ("id" in m ? discovered(m) : discovered(m[0], m[1]))),
    ]),
    state: new InMemoryPluginStateRepository(),
    events: new RecordingEventPublisher(),
    logger: new RecordingLogger(),
    offer: { sdkVersions: ["0.1.0"], capabilities: [] },
  });
  unwrap(await manager.load());
  const calls: { pluginId: string; call: PluginGuestCall }[] = [];
  const recycled: string[] = [];
  const cache = new InMemoryRenditionCache();
  const pluginHosts = {
    call: async (pluginId: string, call: PluginGuestCall) => {
      calls.push({ pluginId, call });
      const value = await answer(call);
      return (
        typeof value === "string" ? err(domainError("PLUGIN_ERROR", "boom", { reason: value })) : ok(value)
      ) as never;
    },
    recycle: async (pluginId: string) => {
      recycled.push(pluginId);
    },
  };
  const deps = {
    plugins: manager,
    access: new FixedAccessPolicy("allow"),
    resolver: new RootResolver({ registry: new InMemoryRootRegistry([vfs]), clock, idleGraceMs: 1_000 }),
    renditionCache: cache,
    urlSigner: new FakeUrlSigner(),
    clock,
  };
  const renditions = new RenditionRenderer({
    pluginHosts,
    cache,
    logger: new RecordingLogger(),
    maxInputBytes: 32,
  });
  return {
    hints: new GetFileHints({ ...deps, renditions }),
    read: new ReadRendition({ ...deps, renditions }),
    calls,
    recycled,
    cache,
    vfs,
    clock,
  };
}

function rendition(placeholder = true) {
  return {
    format: "webp",
    width: 128,
    height: 64,
    ...(placeholder ? { placeholder: { format: "thumbhash", value: "AAAA" } } : {}),
    bytes: (async function* () {
      yield new Uint8Array([1, 2]);
      yield new Uint8Array([3]);
    })(),
  };
}

async function bytesOf(source: AsyncIterable<Uint8Array>): Promise<number[]> {
  const all: number[] = [];
  for await (const chunk of source) all.push(...chunk);
  return all;
}

describe("GetFileHints", () => {
  it("tells ambiguous and missing extensions apart by content, without running plugin code", async () => {
    const { hints, calls } = await setup();
    const answer = unwrap(
      await hints.execute(
        OWNER_IDENTITY,
        ["/media/clip.ts", "/media/code.ts", "/media/README", "/media/photo"].map((text) => ({
          path: p(text),
          probe: true,
        })),
        128,
      ),
    );
    expect(answer.map((hint) => hint.contentType)).toEqual(["video", "text", "text", "image"]);
    expect(calls).toEqual([]);
  });

  it("finds a wrong extension only when asked for any type, by magic rules alone", async () => {
    const { hints } = await setup();
    const ask = (anyType: boolean) =>
      hints.execute(
        OWNER_IDENTITY,
        ["/media/photo.txt", "/media/drawing.png", "/media/code.ts"].map((text) => ({
          path: p(text),
          probe: true,
          anyType,
        })),
        128,
      );
    // The list's look: only the types of the extension; nothing matches, the extension decides.
    expect(unwrap(await ask(false)).map((hint) => hint.contentType)).toEqual([null, null, "text"]);
    // Opening and Info: a PNG named .txt is an image; text named .png keeps its type (no text rule).
    expect(unwrap(await ask(true)).map((hint) => hint.contentType)).toEqual(["image", null, "text"]);
  });

  it("offers a rendition with a token, then its placeholder once it is cached, at the policy's bucket", async () => {
    const { hints, read } = await setup();
    const first = unwrap(
      await hints.execute(OWNER_IDENTITY, [{ path: p("/media/a.png"), rendition: true }], 90),
    );
    expect(first[0]?.rendition).toMatchObject({ state: "available", edge: 128 });
    const token =
      first[0]?.rendition !== undefined && "token" in first[0].rendition ? first[0].rendition.token : "";
    const made = unwrap(await read.execute(token));
    expect(made.info).toEqual({
      format: "webp",
      width: 128,
      height: 64,
      placeholder: { format: "thumbhash", value: "AAAA" },
    });
    expect(await bytesOf(made.bytes)).toEqual([1, 2, 3]);
    const again = unwrap(
      await hints.execute(OWNER_IDENTITY, [{ path: p("/media/a.png"), rendition: true }], 90),
    );
    expect(again[0]?.rendition).toEqual({
      state: "ready",
      token,
      edge: 128,
      placeholder: { format: "thumbhash", value: "AAAA" },
    });
  });

  it("gives a viewer's larger size the placeholder and source size of the list's thumbnail", async () => {
    const { hints, read } = await setup(() => ({
      ...rendition(),
      sourceSize: { width: 4000, height: 3000 },
    }));
    const ask = async (edge: number) =>
      unwrap(await hints.execute(OWNER_IDENTITY, [{ path: p("/media/a.png"), rendition: true }], edge))[0]
        ?.rendition;
    const thumbnail = await ask(128);
    unwrap(await read.execute(thumbnail !== undefined && "token" in thumbnail ? thumbnail.token : ""));
    // Nothing is made at 2048 yet, but the thumbnail's placeholder and the photo's size are known.
    expect(await ask(1900)).toMatchObject({
      state: "available",
      edge: 2048,
      placeholder: { format: "thumbhash", value: "AAAA" },
      pixelSize: { width: 4000, height: 3000 },
    });
  });

  it("makes the smallest rendition for a viewer asking facts when no list brought a placeholder", async () => {
    const { hints, calls } = await setup(() => ({
      ...rendition(),
      sourceSize: { width: 4000, height: 3000 },
    }));
    const ask = async (facts: boolean) =>
      unwrap(
        await hints.execute(OWNER_IDENTITY, [{ path: p("/media/a.png"), rendition: true, facts }], 1900),
      )[0]?.rendition;
    // A list's ask never makes one.
    expect(await ask(false)).not.toHaveProperty("placeholder");
    expect(calls).toEqual([]);
    expect(await ask(true)).toMatchObject({
      state: "available",
      edge: 2048,
      placeholder: { format: "thumbhash", value: "AAAA" },
      pixelSize: { width: 4000, height: 3000 },
    });
    expect(calls.map(({ call }) => call)).toMatchObject([{ method: "renditions.render", maxEdge: 128 }]);
    // Cached now: asked again, nothing is made.
    expect(await ask(true)).toMatchObject({ placeholder: { format: "thumbhash", value: "AAAA" } });
    expect(calls).toHaveLength(1);
    const two = await hints.execute(
      OWNER_IDENTITY,
      ["/media/a.png", "/media/b.png"].map((text) => ({ path: p(text), rendition: true, facts: true })),
      128,
    );
    expect(two).toMatchObject({ ok: false, error: { code: "VALIDATION_ERROR" } });
  });

  it("takes a rendition smaller than its bucket as the source's size when the plugin did not say", async () => {
    const { hints, read } = await setup(() => ({ ...rendition(false), width: 300, height: 200 }));
    const ask = async (edge: number) =>
      unwrap(await hints.execute(OWNER_IDENTITY, [{ path: p("/media/a.png"), rendition: true }], edge))[0]
        ?.rendition;
    const shown = await ask(1000);
    expect(shown).not.toHaveProperty("pixelSize");
    unwrap(await read.execute(shown !== undefined && "token" in shown ? shown.token : ""));
    // Asked 1024, made 300 x 200: a rendition is never enlarged, so that is the whole image.
    expect(await ask(1000)).toMatchObject({ state: "ready", pixelSize: { width: 300, height: 200 } });
    expect(await ask(2000)).toMatchObject({ state: "available", pixelSize: { width: 300, height: 200 } });
  });

  it("answers none for files no rendition plugin covers, and a probed type rules out the extension", async () => {
    const { hints } = await setup(undefined, [
      {
        ...renditionsPlugin("thumbs", "1.0.0"),
        contributes: {
          ...renditionsPlugin("thumbs", "1.0.0").contributes,
          renditions: [{ id: "image", fileTypes: ["image"], extensions: [".ts"] }],
        },
      },
    ]);
    const answer = unwrap(
      await hints.execute(
        OWNER_IDENTITY,
        [
          { path: p("/media/code.ts"), probe: true, rendition: true },
          { path: p("/media/photo"), probe: true, rendition: true },
          { path: p("/media/README"), rendition: true },
        ],
        128,
      ),
    );
    expect(answer.map((hint) => hint.rendition?.state)).toEqual(["none", "available", "none"]);
  });

  it("gives an item error for a gone file or a folder, and refuses more than 200 items", async () => {
    const { hints } = await setup();
    const answer = unwrap(
      await hints.execute(
        OWNER_IDENTITY,
        [{ path: p("/media/gone.png"), rendition: true }, { path: p("/media/d") }],
        128,
      ),
    );
    expect(answer).toEqual([{ error: "NOT_FOUND" }, { error: "NOT_A_FILE" }]);
    const many = Array.from({ length: 201 }, () => ({ path: p("/media/a.png") }));
    expect((await hints.execute(OWNER_IDENTITY, many, 128)).ok).toBe(false);
  });

  it("prefers a third-party rendition plugin over a built-in one", async () => {
    const { hints, read, calls } = await setup(undefined, [
      renditionsPlugin("a-builtin", "1.0.0"),
      [renditionsPlugin("z-installed", "2.0.0"), "installed"],
    ]);
    const answer = unwrap(
      await hints.execute(OWNER_IDENTITY, [{ path: p("/media/a.png"), rendition: true }], 128),
    );
    const hint = answer[0]?.rendition;
    unwrap(await read.execute(hint !== undefined && "token" in hint ? hint.token : ""));
    expect(calls.map((call) => call.pluginId)).toEqual(["z-installed"]);
  });
});

describe("ReadRendition", () => {
  async function tokenFor(hints: GetFileHints, path: string): Promise<string> {
    const answer = unwrap(await hints.execute(OWNER_IDENTITY, [{ path: p(path), rendition: true }], 256));
    const hint = answer[0]?.rendition;
    return hint !== undefined && "token" in hint ? hint.token : "";
  }

  it("makes a rendition once and serves the cache afterwards", async () => {
    const { hints, read, calls, cache } = await setup();
    const token = await tokenFor(hints, "/media/a.png");
    await bytesOf(unwrap(await read.execute(token)).bytes);
    await bytesOf(unwrap(await read.execute(token)).bytes);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.call).toMatchObject({ method: "renditions.render", renditionId: "image", maxEdge: 256 });
    expect([...cache.reads.values()]).toEqual([1]);
  });

  it("shares one render between equal requests and renders one at a time per plugin", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let running = 0;
    let most = 0;
    const { hints, read, calls } = await setup(async () => {
      running += 1;
      most = Math.max(most, running);
      await gate;
      running -= 1;
      return rendition();
    });
    const small = await tokenFor(hints, "/media/a.png");
    const large = unwrap(
      await hints.execute(OWNER_IDENTITY, [{ path: p("/media/a.png"), rendition: true }], 1024),
    );
    const hint = large[0]?.rendition;
    const reads = [small, small, hint !== undefined && "token" in hint ? hint.token : ""].map((token) =>
      read.execute(token),
    );
    for (let turn = 0; turn < 20; turn += 1) await Promise.resolve();
    release();
    const results = await Promise.all(reads);
    expect(results.every((result) => result.ok)).toBe(true);
    expect(calls).toHaveLength(2);
    expect(most).toBe(1);
  });

  it("drops a request no longer wanted before its turn", async () => {
    const { hints, read, calls } = await setup();
    const token = await tokenFor(hints, "/media/a.png");
    const result = await read.execute(token, () => false);
    expect(result.ok ? "" : result.error.code).toBe("CANCELLED");
    expect(calls).toEqual([]);
  });

  it("remembers an expected failure, restarts the plugin host and never asks again", async () => {
    const { hints, read, calls, recycled } = await setup(() => "invalidInput");
    const token = await tokenFor(hints, "/media/a.png");
    const first = await read.execute(token);
    expect(first.ok ? "" : first.error.code).toBe("UNSUPPORTED");
    expect(recycled).toEqual(["thumbs"]);
    const second = await read.execute(token);
    expect(second.ok ? "" : second.error.code).toBe("UNSUPPORTED");
    expect(calls).toHaveLength(1);
    const answer = unwrap(
      await hints.execute(OWNER_IDENTITY, [{ path: p("/media/a.png"), rendition: true }], 256),
    );
    expect(answer[0]?.rendition).toEqual({ state: "failed", edge: 256 });
  });

  it("does not cache an unexpected failure, so a later read tries again", async () => {
    const { hints, read, calls } = await setup(() => "crashed");
    const token = await tokenFor(hints, "/media/a.png");
    expect((await read.execute(token)).ok).toBe(false);
    expect((await read.execute(token)).ok).toBe(false);
    expect(calls).toHaveLength(2);
  });

  it("refuses files above the input limit without asking the plugin", async () => {
    const { hints, read, calls } = await setup();
    const result = await read.execute(await tokenFor(hints, "/media/big.png"));
    expect(result.ok ? "" : result.error.code).toBe("UNSUPPORTED");
    expect(calls).toEqual([]);
  });

  it("answers NOT_FOUND once the file changed and PERMISSION_DENIED for a token it did not sign", async () => {
    const { hints, read, vfs, clock } = await setup();
    const token = await tokenFor(hints, "/media/a.png");
    clock.advance(5_000);
    vfs.seedFile("/a.png", latin1(`${PNG}changed`));
    const changed = await read.execute(token);
    expect(changed.ok ? "" : changed.error.code).toBe("NOT_FOUND");
    const forged = await read.execute(new FakeUrlSigner("other").sign("{}"));
    expect(forged.ok ? "" : forged.error.code).toBe("PERMISSION_DENIED");
  });

  it("expires a token within a day, keeps its URL for a step and tells the browser how long to keep it", async () => {
    const { hints, read, clock } = await setup();
    clock.set(Date.UTC(2026, 0, 1, 7));
    const token = await tokenFor(hints, "/media/a.png");
    clock.set(Date.UTC(2026, 0, 1, 11, 59));
    // The same step (06:00 to 12:00): the same token, so the browser's copy is used again.
    expect(await tokenFor(hints, "/media/a.png")).toBe(token);
    const fresh = unwrap(await read.execute(token));
    await bytesOf(fresh.bytes);
    // Valid until 06:00 the next day: 18 h 1 min from 11:59.
    expect(fresh.maxAgeSeconds).toBe((18 * 60 + 1) * 60);
    clock.set(Date.UTC(2026, 0, 1, 12));
    expect(await tokenFor(hints, "/media/a.png")).not.toBe(token);
    clock.set(Date.UTC(2026, 0, 2, 6));
    const expired = await read.execute(token);
    expect(expired.ok ? "" : expired.error.code).toBe("PERMISSION_DENIED");
  });
});
