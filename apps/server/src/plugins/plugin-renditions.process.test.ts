import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { FsRenditionCache } from "@fdash-app/adapters-node/server";
import type { ByteSource } from "@fdash-app/application";
import { testPath as p, RecordingLogger } from "@fdash-app/application/testing";
import type { Core } from "@fdash-app/core-api";
import { OWNER_IDENTITY, unwrap } from "@fdash-app/domain";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createIsolationCore, type IsolationCore } from "../test-support/isolation-core.ts";
import {
  installRenditionsPlugin,
  VIPS_MODULE,
  writeProbePlugin,
} from "../test-support/renditions-fixture.ts";
import { createTempDir, type TempDir } from "../test-support/temp-dir.ts";
import { trustedWorkerPlugins } from "./plugin-dependencies.ts";

interface VipsImage {
  linear(a: number, b: number): VipsImage;
  cast(format: string): VipsImage;
  copy(options: Record<string, unknown>): VipsImage;
  writeToBuffer(suffix: string, options?: Record<string, unknown>): Uint8Array;
}
interface Vips {
  Image: {
    perlin(width: number, height: number, options: Record<string, unknown>): VipsImage;
    bandjoin(images: VipsImage[]): VipsImage;
  };
}

/** A photo-like test image (Perlin noise), `width` x `height`, as a JPEG or PNG. */
async function testImage(
  width: number,
  height: number,
  suffix: ".jpg" | ".png",
  orientation = 1,
): Promise<Uint8Array> {
  const { default: create } = (await import(VIPS_MODULE)) as { default: (o: object) => Promise<Vips> };
  const vips = await create({ dynamicLibraries: [] });
  const grey = vips.Image.perlin(width, height, { cell_size: 32 }).linear(100, 128);
  const image = vips.Image.bandjoin([grey, grey.linear(0.5, 30), grey.linear(-0.5, 200)])
    .cast("uchar")
    .copy({ interpretation: "srgb" });
  return suffix === ".jpg"
    ? image.writeToBuffer(".jpg", { Q: 85, ...(orientation === 1 ? {} : { keep: "exif" }) })
    : image.writeToBuffer(".png");
}

async function bytesOf(source: ByteSource): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  for await (const chunk of source) chunks.push(chunk);
  return Uint8Array.from(chunks.flatMap((chunk) => [...chunk]));
}

const ascii = (bytes: Uint8Array, from: number, to: number) =>
  String.fromCharCode(...bytes.subarray(from, to));

/**
 * Renditions in real plugin host processes (ADR-0034): the built renditions plugin renders JPEG
 * and PNG thumbnails with wasm-vips only in the host fdash grants worker threads (a built-in
 * whose package digest matches the one taken at startup), with the Squoosh codecs otherwise; no
 * other plugin can obtain worker threads by asking in its manifest.
 */
describe("renditions in real plugin processes", { timeout: 60_000 }, () => {
  let dir: TempDir;
  let builtin: string;
  let isolated: IsolationCore | undefined;
  let cache: FsRenditionCache | undefined;
  let photo: Uint8Array;

  beforeAll(async () => {
    dir = createTempDir("plugin-renditions");
    builtin = join(dir.path, "builtin");
    await installRenditionsPlugin(builtin);
    writeProbePlugin(builtin);
    mkdirSync(join(dir.path, "media"), { recursive: true });
    photo = await testImage(1600, 1200, ".jpg");
    writeFileSync(join(dir.path, "media", "photo.jpg"), photo);
    writeFileSync(join(dir.path, "media", "drawing.png"), await testImage(300, 600, ".png"));
    // The photo's header up to its scan, then garbage: the header reads, decoding fails.
    const scan = photo.findIndex((byte, at) => byte === 0xff && photo[at + 1] === 0xda);
    const broken = photo.slice(0, scan + 2_000);
    broken.fill(0x55, scan);
    writeFileSync(join(dir.path, "media", "broken.jpg"), broken);
    writeFileSync(join(dir.path, "media", "x.probe"), "probe");
  }, 120_000);

  afterEach(async () => {
    await isolated?.close();
    cache?.close();
    isolated = undefined;
    cache = undefined;
  });
  afterAll(() => dir.remove());

  async function start(trusted: Awaited<ReturnType<typeof trustedWorkerPlugins>>): Promise<Core> {
    cache = await FsRenditionCache.open({
      dir: join(dir.path, `cache-${Date.now()}`),
      maxBytes: 1 << 26,
      clock: { now: () => Date.now() },
      logger: new RecordingLogger(),
    });
    isolated = await createIsolationCore(dir.path, {
      builtinPluginsDir: builtin,
      renditions: { trustedWorkerPlugins: trusted, renditionCache: cache, renderTimeoutMs: 30_000 },
    });
    return isolated.core;
  }

  async function rendition(core: Core, name: string, edge: number) {
    const hints = unwrap(
      await core.useCases.getFileHints.execute(
        OWNER_IDENTITY,
        [{ path: p(`/media/${name}`), rendition: true }],
        edge,
      ),
    );
    const hint = hints[0]?.rendition;
    const token = hint !== undefined && "token" in hint ? hint.token : "";
    const made = await core.useCases.readRendition.execute(token);
    if (!made.ok) return { error: made.error };
    return { info: made.value.info, bytes: await bytesOf(made.value.bytes) };
  }

  const logged = () => isolated?.logger.records.map((entry) => entry.message) ?? [];

  it("renders WebP thumbnails with a placeholder in the trusted host, then serves them from the cache", async () => {
    const core = await start(await trustedWorkerPlugins(builtin));
    const made = await rendition(core, "photo.jpg", 256);
    expect(made.info).toMatchObject({ format: "webp", width: 256, height: 192 });
    expect(made.info?.placeholder?.format).toBe("thumbhash");
    expect(ascii(made.bytes ?? new Uint8Array(), 8, 12)).toBe("WEBP");
    const tall = await rendition(core, "drawing.png", 128);
    expect(tall.info).toMatchObject({ width: 64, height: 128 });
    // The plugin reads the source's own size: viewers zoom by it (ADR-0034, viewer use).
    expect(tall.info?.sourceSize).toEqual({ width: 300, height: 600 });
    expect(logged()).not.toContain("wasm-vips did not load; using the Squoosh codecs");
    const [hint] = unwrap(
      await core.useCases.getFileHints.execute(
        OWNER_IDENTITY,
        [{ path: p("/media/photo.jpg"), rendition: true }],
        256,
      ),
    );
    expect(hint?.rendition?.state).toBe("ready");
    // The second read is a cache hit: served from the cache, nothing made or stored again.
    if (cache === undefined) throw new Error("the cache was not opened");
    const reads = vi.spyOn(cache, "read");
    const stores = vi.spyOn(cache, "store");
    expect((await rendition(core, "photo.jpg", 256)).bytes).toEqual(made.bytes);
    expect(reads).toHaveBeenCalledTimes(1);
    expect(stores).not.toHaveBeenCalled();
  });

  it("remembers a file it cannot decode and starts the host afresh", async () => {
    const core = await start(await trustedWorkerPlugins(builtin));
    const broken = await rendition(core, "broken.jpg", 256);
    expect(broken.error?.code).toBe("UNSUPPORTED");
    const [hint] = unwrap(
      await core.useCases.getFileHints.execute(
        OWNER_IDENTITY,
        [{ path: p("/media/broken.jpg"), rendition: true }],
        256,
      ),
    );
    expect(hint?.rendition?.state).toBe("failed");
    // The next render runs in a fresh host and works.
    expect((await rendition(core, "photo.jpg", 128)).info?.width).toBe(128);
  });

  it("gives a changed package no worker threads; it renders with the Squoosh codecs", async () => {
    const trusted = await trustedWorkerPlugins(builtin);
    appendFileSync(join(builtin, "renditions", "dist", "server.js"), "\n// changed after startup\n");
    try {
      const core = await start(trusted);
      const made = await rendition(core, "photo.jpg", 128);
      expect(made.info).toMatchObject({ format: "webp", width: 128, height: 96 });
      expect(logged()).toContain(
        "A plugin's package differs from the one shipped with fdash; it gets no worker threads",
      );
    } finally {
      await installRenditionsPlugin(builtin);
    }
  });

  it("runs every other plugin without worker threads, whatever its manifest asks", async () => {
    const core = await start(await trustedWorkerPlugins(builtin));
    const probed = await rendition(core, "x.probe", 128);
    expect(probed.info?.placeholder).toEqual({ format: "probe", value: "worker=false threads=false" });
  });
});
