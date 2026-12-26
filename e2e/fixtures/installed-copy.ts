import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import type { RestartStateDto, StagedPluginDto } from "@fdash-app/contracts";
import { type APIRequestContext, expect } from "@playwright/test";
import { CONFIG_DIR } from "./run-folders.ts";
import { zipBytes } from "./zip-file.ts";

const HEADERS = { "x-fdash": "1" };

/** A copy of an installed test plugin under another id, so a test may update and remove it. */
export interface PluginCopy {
  /** The plugin it is made of, installed in version 1.0.0. */
  readonly of: string;
  readonly id: string;
  /** What reads otherwise in the copy, in all its files. */
  readonly texts: Readonly<Record<string, string>>;
}

/** Installs the copy, or updates it; it is there after {@link restartCore}. */
export async function installCopy(
  request: APIRequestContext,
  { of, id, texts }: PluginCopy,
  version: string,
  changed: Readonly<Record<string, string>> = {},
): Promise<void> {
  const folder = join(CONFIG_DIR, "plugins", of, "1.0.0");
  const replaced = Object.entries({ [of]: id, ...texts, ...changed });
  const files = readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => {
      const path = join(entry.parentPath, entry.name);
      const text = replaced.reduce((now, [from, to]) => now.replaceAll(from, to), readFileSync(path, "utf8"));
      const isManifest = entry.name === "manifest.json";
      const content = isManifest ? JSON.stringify({ ...(JSON.parse(text) as object), version }) : text;
      return [relative(folder, path).replaceAll("\\", "/"), content] as const;
    });
  const staged = await request.post(`/api/v1/plugins?name=${id}.fdplug`, {
    headers: { ...HEADERS, "content-type": "application/octet-stream" },
    data: zipBytes(Object.fromEntries(files)),
  });
  if (!staged.ok()) throw new Error(`Package not taken: ${staged.status()} ${await staged.text()}`);
  const { token } = (await staged.json()) as StagedPluginDto;
  const confirmed = await request.post(`/api/v1/plugins/staged/${token}/confirm`, { headers: HEADERS });
  if (!confirmed.ok()) throw new Error(`Package not installed: ${confirmed.status()}`);
}

/** Removes copies with their data; they are gone after {@link restartCore}. */
export async function removeCopies(request: APIRequestContext, copies: readonly PluginCopy[]): Promise<void> {
  for (const { id } of copies) {
    const removed = await request.delete(`/api/v1/plugins/${id}?deleteData=true`, { headers: HEADERS });
    if (!removed.ok() && removed.status() !== 404) throw new Error(`Not removed: ${removed.status()}`);
  }
}

/** Restarts the core as "Restart now" on another device does, and waits until it is back. */
export async function restartCore(request: APIRequestContext): Promise<void> {
  const startId = async () =>
    ((await (await request.get("/api/v1/system/restart")).json()) as RestartStateDto).startId;
  const before = await startId();
  const asked = await request.post("/api/v1/system/restart", { headers: HEADERS, data: { mode: "now" } });
  if (!asked.ok()) throw new Error(`No restart: ${asked.status()}`);
  await expect
    .poll(async () => (await startId().catch(() => before)) !== before, { timeout: 60_000 })
    .toBe(true);
}
