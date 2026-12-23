import type { PluginDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { ContentTypes, coreProbe, type ProbedFile, type ProbeLook } from "./content-types.ts";

const file = (name: string, mtimeMs = 1): ProbedFile => ({
  path: { rootId: "work", segments: [name] },
  size: 10,
  mtimeMs,
});

const plugin = (version: string): PluginDto => ({
  id: "file-types",
  name: "File types",
  version,
  source: "builtin",
  status: "enabled",
  permissions: { fs: "none", network: [] },
  commands: [],
});

function recording(answer: (name: string, look: ProbeLook) => string | null) {
  const asked: { names: string[]; look: ProbeLook }[] = [];
  const store = new ContentTypes(async (files, look) => {
    const names = files.map((one) => {
      const last = one.path.segments.at(-1);
      return typeof last === "string" ? last : "";
    });
    asked.push({ names, look });
    return names.map((name) => answer(name, look));
  });
  store.setPlugins([plugin("1.0.0")]);
  return { store, asked };
}

describe("ContentTypes (ADR-0034)", () => {
  it("asks once per file revision and look, in one batch, and keeps the answers", async () => {
    const { store, asked } = recording((name, look) =>
      name === "photo.txt" && look === "open" ? "image" : null,
    );
    let heard = 0;
    store.subscribe(() => {
      heard += 1;
    });
    expect(store.known(file("README"), "list")).toBeUndefined();
    await Promise.all([
      store.request([file("README"), file("clip.ts"), file("README")], "list"),
      store.request([file("README")], "list"),
    ]);
    expect(asked).toEqual([{ names: ["README", "clip.ts"], look: "list" }]);
    expect(store.known(file("README"), "list")).toBeNull();
    expect(heard).toBe(1);
    expect(await store.probe(file("photo.txt"), "open")).toBe("image");
    expect(await store.probe(file("photo.txt"), "open")).toBe("image");
    expect(asked).toHaveLength(2);
    // The best answer prefers what opening found; a new revision is asked again.
    expect(store.best(file("photo.txt"))).toBe("image");
    expect(store.known(file("photo.txt", 2), "open")).toBeUndefined();
  });

  it("forgets the answers when the enabled plugins change, and counts a failed request as no match", async () => {
    let fail = false;
    const store = new ContentTypes(async (files) => {
      if (fail) throw new Error("offline");
      return files.map(() => "text");
    });
    store.setPlugins([plugin("1.0.0")]);
    await store.request([file("README")], "list");
    expect(store.known(file("README"), "list")).toBe("text");
    store.setPlugins([plugin("1.1.0")]);
    expect(store.known(file("README"), "list")).toBeUndefined();
    fail = true;
    expect(await store.probe(file("README"), "list")).toBeNull();
    expect(store.known(file("README"), "list")).toBeNull();
  });

  it("asks the core with anyType only for the open look, and reads an item error as no match", async () => {
    const bodies: unknown[] = [];
    const probe = coreProbe({
      fileHints: async ({ body }) => {
        bodies.push(body);
        return { ok: true, value: { items: [{ contentType: "image" }, { error: "NOT_FOUND" }] } };
      },
    });
    expect(await probe([file("a"), file("b")], "open")).toEqual(["image", null]);
    await probe([file("a")], "list");
    expect(bodies).toEqual([
      {
        items: [
          { path: file("a").path, probe: true, anyType: true },
          { path: file("b").path, probe: true, anyType: true },
        ],
        edge: 1,
      },
      { items: [{ path: file("a").path, probe: true }], edge: 1 },
    ]);
  });
});
