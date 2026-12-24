import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const read = (path: string) =>
  readFile(fileURLToPath(new URL(`../../../rust/${path}`, import.meta.url)), "utf8");

/** The strings of the list `name = [...]` in a TOML file. */
function list(toml: string, name: string): string[] {
  const body = new RegExp(`^${name} = \\[([^\\]]*)\\]`, "m").exec(toml)?.[1] ?? "";
  return [...body.matchAll(/^\s*"([^"]+)"/gm)].map(([, value]) => value ?? "");
}

describe("the licences of the crates", () => {
  it("come from the same cargo-about in the image and in the desktop app", async () => {
    const versions = ["../Dockerfile", "../tooling/rust/cargo-about.mjs"].map(
      async (path) => /cargo-about@([\d.]+)/.exec(await read(path))?.[1],
    );
    const [image, desktop] = await Promise.all(versions);
    expect(desktop).toMatch(/^\d/);
    expect(desktop).toBe(image);
  });

  it("are the same for the check in CI and for the texts that ship", async () => {
    const [deny, about] = await Promise.all([read("deny.toml"), read("about.toml")]);
    // deny.toml allows the root certificates' licence for that one crate only.
    const root = /crate = "webpki-roots", allow = \["([^"]+)"\]/.exec(deny)?.[1];
    expect(list(about, "accepted").sort()).toEqual([...list(deny, "allow"), root].sort());
    expect(list(about, "accepted")).toContain("MIT");
    expect(list(about, "targets")).toEqual(list(deny, "targets"));
  });

  it("are the same for both in the plugins", async () => {
    const [deny, about] = await Promise.all([read("../plugins/deny.toml"), read("../plugins/about.toml")]);
    expect(list(about, "accepted")).toEqual(list(deny, "allow"));
    expect(list(about, "accepted")).toContain("MIT");
    expect(list(about, "targets")).toEqual(list(deny, "targets"));
  });
});
