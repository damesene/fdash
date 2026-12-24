import { type RenditionHintDto, routes } from "@fdash-app/contracts";
import { expect } from "vitest";
import type { TestedCore } from "./core.ts";
import { change, inMedia } from "./requests.ts";

/** What the core knows of a rendition of the file in `media` with about `edge` pixels. */
export async function hintOf(
  core: TestedCore,
  name: string,
  { edge = 100, ...more }: { readonly edge?: number; readonly facts?: boolean } = {},
): Promise<RenditionHintDto | undefined> {
  const items = [{ path: inMedia(name), rendition: true, ...more }];
  const response = await change(core, "POST", "/fs/hints", { items, edge });
  expect(response.status).toBe(200);
  return routes.fileHints.response.parse(await response.json()).items[0]?.rendition;
}

export const readRendition = (core: TestedCore, token: string | undefined): Promise<Response> =>
  core.request(`/fs/rendition?token=${encodeURIComponent(token ?? "")}`);
