import { describe, expect, it } from "vitest";
import type { FrameWindow } from "./frame-window.ts";
import { FrameCallError } from "./page-api.ts";
import { pageText } from "./page-text.ts";
import type { TextScanProgress } from "./text-scans.ts";

const PATH = { rootId: "media", segments: ["a.log"] };
const UTF8 = { encoding: "utf-8" } as const;

/** A page whose reads answer what `answers` says, one after the other. */
function textOf(answers: readonly { readonly status?: number; readonly chunks: readonly string[] }[]) {
  const asked: string[] = [];
  let urls = 0;
  let cancelled = 0;
  const view = {
    TextDecoder,
    fetch: async (url: string) => {
      const { status = 200, chunks } = answers[asked.length] ?? { chunks: [] };
      asked.push(url);
      const left = chunks.map((chunk) => new TextEncoder().encode(chunk));
      return {
        status,
        ok: status === 200,
        json: async (): Promise<unknown> => JSON.parse(chunks.join("")),
        body: {
          getReader: () => ({
            read: async () => (left.length === 0 ? { done: true } : { done: false, value: left.shift() }),
            cancel: async () => {
              cancelled += 1;
            },
          }),
        },
      };
    },
  } as unknown as FrameWindow;
  const call = async () => {
    urls += 1;
    return { url: `https://fdash/api/v1/fs/text?token=t${urls}`, expiresInSeconds: 3600 };
  };
  const text = pageText(view, call as never, () => undefined, PATH);
  return { text, asked, cancelled: () => cancelled };
}

describe("pageText", () => {
  it("answers a line and tells the progress, however the answer is cut", async () => {
    const { text, asked } = textOf([
      {
        chunks: [
          '{"type":"waiting"}\n{"type":"prog',
          'ress","read":5,"of":10}\n{"type":"line","line":3,"byte":12,"lines":9}\n{"type":"end","size":50}\n',
        ],
      },
    ]);
    const seen: TextScanProgress[] = [];
    const line = await text.lines({ byte: 14 }, { ...UTF8, onProgress: (progress) => seen.push(progress) });
    expect(line).toEqual({ line: 3, byte: 12, lines: 9, size: 50 });
    expect(seen).toEqual(["waiting", { read: 5, of: 10 }]);
    expect(asked).toEqual(["https://fdash/api/v1/fs/text/lines?token=t1&byte=14&encoding=utf-8"]);
  });

  it("asks for a new address when the old one no longer reads", async () => {
    const answer = '{"type":"line","line":1,"byte":0}\n{"type":"end","size":5}\n';
    const { text, asked } = textOf([{ status: 410, chunks: [] }, { chunks: [answer] }]);
    expect(await text.lines({ line: 1 }, UTF8)).toMatchObject({ line: 1, byte: 0 });
    expect(asked[1]).toContain("token=t2&line=1");
  });

  it("rejects with what fdash says, before the scan and during it", async () => {
    const error = { code: "NOT_FOUND", message: "Gone" };
    const { text, cancelled } = textOf([
      { status: 404, chunks: [JSON.stringify({ error })] },
      {
        chunks: [
          `${JSON.stringify({ type: "error", error: { ...error, details: { reason: "sourceChanged" } } })}\n`,
        ],
      },
    ]);
    await expect(text.lines({ line: 1 }, UTF8)).rejects.toThrow("Gone");
    const failure = await text.lines({ line: 1 }, UTF8).catch((caught: unknown) => caught);
    expect(failure).toBeInstanceOf(FrameCallError);
    expect(failure).toMatchObject({ code: "NOT_FOUND", details: { reason: "sourceChanged" } });
    expect(cancelled()).toBe(1);
  });

  it("answers matches, forward and back", async () => {
    const end = '{"type":"end","size":50}\n';
    const { text, asked } = textOf([
      { chunks: [`{"type":"match","byte":3,"bytes":2}\n{"type":"match","byte":9,"bytes":2}\n${end}`] },
      { chunks: [end] },
    ]);
    const found = await text.matches({ query: "a &", limit: 2, from: 3 }, UTF8);
    expect(found).toEqual({
      matches: [
        { byte: 3, bytes: 2 },
        { byte: 9, bytes: 2 },
      ],
      size: 50,
    });
    const search = { query: "a", limit: 1, to: 3, back: true, matchCase: true };
    expect(await text.matches(search, UTF8)).toEqual({ matches: [], size: 50 });
    expect(asked.map((url) => url.replace(/^.*token=t1&/, ""))).toEqual([
      "query=a%20%26&from=3&limit=2&encoding=utf-8",
      "query=a&matchCase=true&to=3&limit=1&direction=back&encoding=utf-8",
    ]);
  });

  it("counts matches part by part", async () => {
    const part = { byte: 0, bytes: 10, matches: 7 };
    const { text, asked } = textOf([
      { chunks: [`${JSON.stringify({ type: "part", ...part })}\n{"type":"end","size":50,"matches":7}\n`] },
    ]);
    expect(await text.countMatches({ query: "a" }, UTF8)).toEqual({ parts: [part], matches: 7, size: 50 });
    expect(asked[0]).toContain("/matches?token=t1&query=a&limit=0&");
  });

  it("rejects an answer that was cut off or is of another shape", async () => {
    const { text } = textOf([
      { chunks: ['{"type":"line","line":1,"byte":0}\n'] },
      { chunks: ['{"type":"else"}\n'] },
    ]);
    await expect(text.lines({ line: 1 }, UTF8)).rejects.toMatchObject({ code: "IO_ERROR" });
    await expect(text.lines({ line: 1 }, UTF8)).rejects.toMatchObject({ code: "PROTOCOL_ERROR" });
  });
});
