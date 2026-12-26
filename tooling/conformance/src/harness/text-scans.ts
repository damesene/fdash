import {
  encodeQuery,
  PluginFileUrlResponseSchema,
  type TextLinesItem,
  TextLinesItemSchema,
  type TextMatchesItem,
  TextMatchesItemSchema,
} from "@fdash-app/contracts";
import { expect } from "vitest";
import type { TestedCore } from "./core.ts";

/** The token of a page of the plugin `pages` for the scans of a file. */
export async function textToken(core: TestedCore, path: string): Promise<string> {
  const response = await core.request(`/plugins/pages/text-url${encodeQuery({ path })}`);
  const body = await response.text();
  expect(response.status, body).toBe(200);
  return PluginFileUrlResponseSchema.parse(JSON.parse(body)).token;
}

export type LineQuestion = Readonly<Record<string, string>>;

/** Asks `GET /fs/text/lines`, in UTF-8 unless the question names another encoding. */
export function askLines(core: TestedCore, token: string, question: LineQuestion, init?: RequestInit) {
  const query = encodeQuery({ token, encoding: "utf-8", ...question });
  return core.request(`/fs/text/lines${query}`, init);
}

/** What an answer says at its end: its line and the size of the file, or its error. */
export async function lineOf(response: Response) {
  const text = await response.text();
  expect(response.status, text).toBe(200);
  const items = text
    .trimEnd()
    .split("\n")
    .map((line) => TextLinesItemSchema.parse(JSON.parse(line)));
  const last = items.at(-1);
  const found = items.find((item): item is TextLinesItem & { type: "line" } => item.type === "line");
  if (last?.type !== "end" || found === undefined) throw new Error(`Ended with ${JSON.stringify(last)}`);
  const { type: _, ...line } = found;
  return { ...line, size: last.size };
}

/** Asks `GET /fs/text/matches`, in UTF-8 and for at most 100 matches unless the question says otherwise. */
export function askMatches(core: TestedCore, token: string, question: LineQuestion, init?: RequestInit) {
  const query = encodeQuery({ token, encoding: "utf-8", limit: "100", ...question });
  return core.request(`/fs/text/matches${query}`, init);
}

/** What an answer found, without how far it was meanwhile. */
export async function matchesOf(response: Response) {
  const text = await response.text();
  expect(response.status, text).toBe(200);
  const items: TextMatchesItem[] = text
    .trimEnd()
    .split("\n")
    .map((line) => TextMatchesItemSchema.parse(JSON.parse(line)));
  const of = <T extends TextMatchesItem["type"]>(type: T) =>
    items.filter((item): item is Extract<TextMatchesItem, { type: T }> => item.type === type);
  const [end] = of("end");
  if (end === undefined) throw new Error(`Ended with ${JSON.stringify(items.at(-1))}`);
  const parts = of("part").map(({ type: _, ...part }) => part);
  return { matches: of("match").map(({ byte, bytes }) => [byte, bytes]), parts, end };
}
