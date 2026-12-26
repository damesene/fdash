import {
  ErrorBodySchema,
  encodeQuery,
  type FRAME_CALL_CAPABILITIES,
  type FrameRpcMethod,
  type TextLinesItem,
  TextLinesItemSchema,
  type TextMatchesItem,
  TextMatchesItemSchema,
} from "@fdash-app/contracts";
import { fileAccess } from "./file-access.ts";
import type { FrameWindow } from "./frame-window.ts";
import { jsonLines } from "./json-lines.ts";
import { FrameCallError, type FrameFile, type Params, type Result } from "./page-api.ts";
import type {
  PageText,
  TextLine,
  TextMatch,
  TextMatchCount,
  TextScanOptions,
  TextSearch,
} from "./text-scans.ts";

type Call = <M extends FrameRpcMethod>(method: M, params: Params<M>) => Promise<Result<M>>;

/** `page.text`: the scans of one file. `offered` throws for a call this fdash does not have. */
export function pageText(
  view: FrameWindow,
  call: Call,
  offered: (method: keyof typeof FRAME_CALL_CAPABILITIES) => void,
  path: FrameFile["path"],
): PageText {
  const access = fileAccess({ fileUrl: () => call("text.url", { path }) }, path);

  /** Asks one of the text routes; `take` gets each line of the answer but those of its progress and its failure. */
  async function scan<Item extends { readonly type: string }>(
    route: string,
    query: Readonly<Record<string, string | undefined>>,
    options: TextScanOptions,
    read: (value: unknown) => Item | undefined,
    take: (item: Item) => void,
  ): Promise<void> {
    offered("text.url");
    const { fetch, TextDecoder: Decoder } = view;
    if (fetch === undefined || Decoder === undefined) {
      throw new FrameCallError({
        code: "UNSUPPORTED",
        message: "This page cannot read an answer as it comes",
      });
    }
    const asked = encodeQuery({ ...query, encoding: options.encoding }).slice(1);
    const init = options.signal === undefined ? {} : { signal: options.signal as never };
    const answer = await access.fetch((url) =>
      fetch.call(view, `${url.replace("?", `/${route}?`)}&${asked}`, init),
    );
    if (!answer.ok || answer.body === null) throw await refusal(answer);
    for await (const value of jsonLines(answer.body.getReader(), new Decoder())) {
      const item = read(value);
      if (item === undefined) throw invalidAnswer();
      take(item);
    }
  }

  /** Asks for matches or for their counts; answers the end. */
  async function find(
    { query, matchCase, from, to }: TextSearch,
    wanted: Readonly<Record<string, string | undefined>>,
    options: TextScanOptions,
    take: (item: TextMatchesItem) => void,
  ): Promise<MatchesEnd> {
    const byte = (at: number | undefined) => (at === undefined ? undefined : String(Math.max(0, at)));
    const asked = {
      query,
      matchCase: matchCase === true ? "true" : undefined,
      from: byte(from),
      to: byte(to),
      ...wanted,
    };
    let end: MatchesEnd | undefined;
    await scan<TextMatchesItem>("matches", asked, options, parsed(TextMatchesItemSchema), (item) => {
      if (item.type === "match" || item.type === "part") take(item);
      else if (item.type === "end") end = item;
      else common(item, options);
    });
    if (end === undefined) throw interrupted();
    return end;
  }

  return {
    lines: async (at, options) => {
      let line: Omit<TextLine, "size"> | undefined;
      let size: number | undefined;
      const query =
        "byte" in at ? { byte: String(Math.max(0, at.byte)) } : { line: String(Math.max(1, at.line)) };
      await scan<TextLinesItem>("lines", query, options, parsed(TextLinesItemSchema), (item) => {
        if (item.type === "line") line = { line: item.line, byte: item.byte, lines: item.lines };
        else if (item.type === "end") size = item.size;
        else common(item, options);
      });
      if (line === undefined || size === undefined) throw interrupted();
      return { ...line, size };
    },
    matches: async ({ limit, back, ...search }, options) => {
      const direction = back === true ? "back" : undefined;
      const matches: TextMatch[] = [];
      const { size } = await find(search, { limit: String(limit), direction }, options, (item) => {
        if (item.type === "match") matches.push({ byte: item.byte, bytes: item.bytes });
      });
      return { matches, size };
    },
    countMatches: async (search, options) => {
      const parts: TextMatchCount[] = [];
      const { size, matches } = await find(search, { limit: "0" }, options, (item) => {
        if (item.type === "part") parts.push({ byte: item.byte, bytes: item.bytes, matches: item.matches });
      });
      return { parts, matches: matches ?? 0, size };
    },
  };
}

type MatchesEnd = Extract<TextMatchesItem, { type: "end" }>;
type Common = Extract<TextLinesItem, { type: "waiting" | "progress" | "error" }>;

/** The lines both answers may have: how far the scan is, and why it ended without its answer. */
function common(item: Common, options: TextScanOptions): void {
  if (item.type === "error") throw new FrameCallError(item.error);
  options.onProgress?.(item.type === "waiting" ? "waiting" : { read: item.read, of: item.of });
}

function parsed<Item>(schema: {
  safeParse(value: unknown): { readonly success: boolean; readonly data?: Item };
}): (value: unknown) => Item | undefined {
  return (value) => schema.safeParse(value).data;
}

async function refusal(answer: { json(): Promise<unknown> }): Promise<FrameCallError> {
  const body = await answer.json().catch(() => undefined);
  const error = ErrorBodySchema.safeParse((body as { error?: unknown } | undefined)?.error);
  return error.success ? new FrameCallError(error.data) : invalidAnswer();
}

const invalidAnswer = () =>
  new FrameCallError({ code: "PROTOCOL_ERROR", message: "Invalid answer of a scan of a text file" });

const interrupted = () =>
  new FrameCallError({ code: "IO_ERROR", message: "The scan of the text file was interrupted" });
