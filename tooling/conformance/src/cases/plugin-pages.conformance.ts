import { cp, mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  API_PREFIX,
  encodeQuery,
  ListPluginsResponseSchema,
  PluginColumnResponseSchema,
  PluginDataEntrySchema,
  PluginDataKeysSchema,
  PluginFileUrlResponseSchema,
  type VfsPathDto,
} from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { useTestedCore } from "../harness/core.ts";
import { change, inMedia, rawRequest, refusal } from "../harness/requests.ts";

/** The page of a plugin runs in a sandbox of the browser and reads a file only with a token (brief 8.7). */
describe("a plugin with a page", { timeout: 60_000 }, () => {
  const core = useTestedCore({
    plugins: true,
    async prepare({ media, plugins }) {
      await writeFile(join(media, "a.txt"), "hello world");
      await writeFile(join(media, "b.txt"), "other");
      await mkdir(join(media, "folder"));
      // The same plugin once more, without the permission to read files.
      const manifest = await readFile(join(plugins, "pages/manifest.json"), "utf8");
      await cp(join(plugins, "pages"), join(plugins, "blind"), { recursive: true });
      const blind = manifest
        .replace('"id": "pages"', '"id": "blind"')
        .replaceAll('"pages.', '"blind.')
        .replace('"fs": "read"', '"fs": "none"')
        .replace(', "frame.kv"', "");
      await writeFile(join(plugins, "blind/manifest.json"), blind);
    },
  });
  const ASSETS = "/plugins/pages/1.0.0/assets";
  const askForUrl = (plugin: string, path = "/media/a.txt") =>
    core().request(`/plugins/${plugin}/file-url?${new URLSearchParams({ path })}`);
  const tokenFor = async (path?: string) => {
    const response = await askForUrl("pages", path);
    expect(response.status).toBe(200);
    const grant = PluginFileUrlResponseSchema.parse(await response.json());
    expect(grant.expiresInSeconds).toBe(3600);
    return grant.token;
  };
  const read = (token: string, init?: RequestInit) =>
    core().request(`/fs/cap?${new URLSearchParams({ token })}`, init);

  it("tells the pages for tabs of their own, with the command that opens each, and serves them", async () => {
    const { plugins } = ListPluginsResponseSchema.parse(await (await core().request("/plugins")).json());
    const plugin = plugins.find((each) => each.id === "pages");
    expect(plugin?.pages).toEqual([{ id: "pages.tab", title: "Tab", page: "tab/index.html", mobile: false }]);
    expect(plugin?.commands).toMatchObject([{ id: "pages.open", page: "pages.tab" }]);
    const page = await core().request(`${ASSETS}/tab/index.html`);
    expect(await page.text()).toContain("<p>tab</p>");
  });

  it("keeps data of the user for its pages, apart from other plugins and within limits", async () => {
    const at = (key: string, plugin = "pages") => `/plugins/${plugin}/kv${encodeQuery({ key })}`;
    const read = async (key: string) => {
      const response = await core().request(at(key));
      expect(response.status).toBe(200);
      return PluginDataEntrySchema.parse(await response.json()).value;
    };
    const set = (key: string, value: unknown) => change(core(), "PUT", "/plugins/pages/kv", { key, value });
    const keys = async (prefix: string) => {
      const response = await core().request(`/plugins/pages/kv/keys${encodeQuery({ prefix })}`);
      return PluginDataKeysSchema.parse(await response.json()).keys;
    };
    const odd = "film/é & ?=%";
    const value = { title: "Vetřelec", years: [1979, null] };
    expect(await read(odd)).toBeUndefined();
    expect((await set(odd, value)).status).toBe(204);
    expect((await set("film/2", null)).status).toBe(204);
    expect((await set("other", 1)).status).toBe(204);
    expect(await read(odd)).toEqual(value);
    expect(await read("film/2")).toBeNull();
    expect(await keys("film/")).toEqual(["film/2", odd]);
    expect((await change(core(), "DELETE", at("film/2"))).status).toBe(204);
    expect((await change(core(), "DELETE", at("film/2"))).status).toBe(204);
    expect(await keys("film/")).toEqual([odd]);
    await refusal(await set("big", "x".repeat(64 * 1024)), 400, "VALIDATION_ERROR");
    await refusal(await core().request(at(odd, "blind")), 403, "PERMISSION_DENIED");
  });

  it("has its files served under the policy of the sandbox, for good", async () => {
    const page = await core().request(`${ASSETS}/ui/index.html`);
    expect(page.status).toBe(200);
    expect(await page.text()).toContain("<p>page</p>");
    expect(Object.fromEntries(page.headers)).toMatchObject({
      "content-type": "text/html; charset=utf-8",
      "access-control-allow-origin": "*",
      "x-content-type-options": "nosniff",
      "cache-control": "public, max-age=31536000, immutable",
    });
    const policy = page.headers.get("content-security-policy");
    expect(policy).toMatch(/^sandbox allow-scripts; default-src 'none'/);
    expect(policy).toContain("frame-ancestors 'self'");
    const head = await core().request(`${ASSETS}/ui/app.js`, { method: "HEAD" });
    expect(head.status).toBe(200);
    expect(head.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect(head.headers.get("content-length")).toBe("7");
  });

  it.each([
    `${ASSETS}/server.js`,
    `${ASSETS}/manifest.json`,
    "/plugins/pages/2.0.0/assets/ui/index.html",
    `${ASSETS}/ui/%2E%2E/server.js`,
    `${ASSETS}/ui/..%2Fserver.js`,
  ])("shows nothing else of its package: %s", async (path) => {
    const answer = await rawRequest(core(), "GET", `${API_PREFIX}${path}`);
    expect([400, 404]).toContain(answer.status);
    expect(answer.body).not.toContain("compute");
  });

  it("reads the file of its token from any origin, whole and in parts", async () => {
    const token = await tokenFor();
    const whole = await read(token, { headers: { origin: "null" } });
    expect(whole.status).toBe(200);
    expect(await whole.text()).toBe("hello world");
    expect(Object.fromEntries(whole.headers)).toMatchObject({
      "content-type": "text/plain; charset=utf-8",
      "access-control-allow-origin": "*",
      "cross-origin-resource-policy": "cross-origin",
    });
    expect(whole.headers.get("content-security-policy")).toMatch(/^sandbox;/);
    expect(whole.headers.get("set-cookie")).toBeNull();

    const part = await read(token, { headers: { range: "bytes=6-" } });
    expect(part.status).toBe(206);
    expect(await part.text()).toBe("world");
    expect(part.headers.get("content-range")).toBe("bytes 6-10/11");
    expect(part.headers.get("access-control-expose-headers")).toContain("content-range");
    const preflight = await read(token, { method: "OPTIONS" });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-headers")).toBe("range");
  });

  it("gets nothing with a token that was changed", async () => {
    const [payload = "", signature = ""] = (await tokenFor()).split(".");
    const [otherPayload = ""] = (await tokenFor("/media/b.txt")).split(".");
    const flipped = (signature.startsWith("A") ? "B" : "A") + signature.slice(1);
    for (const token of [`${payload}.${flipped}`, `${otherPayload}.${signature}`]) {
      const response = await read(token);
      // The page has to be able to read the refusal too.
      expect(response.headers.get("access-control-allow-origin")).toBe("*");
      await refusal(response, 403, "PERMISSION_DENIED");
    }
  });

  it("gets a token only when it may read files", async () => {
    await refusal(await askForUrl("blind"), 403, "PERMISSION_DENIED");
    await refusal(await askForUrl("missing"), 404, "NOT_FOUND");
    await refusal(await askForUrl("pages", "/media/none.txt"), 404, "NOT_FOUND");
  });

  it("reads nothing while it is disabled", async () => {
    const token = await tokenFor();
    expect((await change(core(), "POST", "/plugins/pages/disable")).status).toBe(200);
    await refusal(await read(token), 403, "PERMISSION_DENIED");
    expect((await change(core(), "POST", "/plugins/pages/enable")).status).toBe(200);
    expect((await read(token)).status).toBe(200);
  });

  it("computes its columns for the entries shown, and again only for those that changed", async () => {
    const compute = (column: string, ...paths: VfsPathDto[]) =>
      change(core(), "POST", `/plugins/pages/columns/pages.${column}`, { paths });
    const values = async (...request: Parameters<typeof compute>) => {
      const response = await compute(...request);
      expect(response.status).toBe(200);
      return PluginColumnResponseSchema.parse(await response.json()).values;
    };
    expect(await values("size", inMedia("a.txt"), inMedia("folder"), inMedia("b.txt"))).toEqual([
      11,
      null,
      5,
    ]);
    const [first = null] = await values("asked", inMedia("a.txt"));
    expect(first).toBeTypeOf("number");
    expect(await values("asked", inMedia("a.txt"), inMedia("b.txt"))).toEqual([first, Number(first) + 1]);
    await writeFile(join(core().media, "b.txt"), "changed");
    expect(await values("asked", inMedia("a.txt"), inMedia("b.txt"))).toEqual([first, Number(first) + 2]);
    await refusal(await compute("other", inMedia("a.txt")), 404, "NOT_FOUND");
    await refusal(await compute("size", inMedia("none.txt")), 404, "NOT_FOUND");
  });
});
