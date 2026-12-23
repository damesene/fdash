import type { FrameFile, FramePage } from "./frame-page.ts";

/**
 * How long before its stated end a content URL counts as expired: the page's clock and fdash's
 * differ a little, and a read started just before the end must not meet the end halfway.
 */
export const FILE_URL_MARGIN_MS = 30_000;

/** Statuses fdash answers for a content URL that no longer reads: refused (403) or gone (410). */
const EXPIRED_STATUSES: ReadonlySet<number> = new Set([403, 410]);

/** An answer whose status the page can see (a DOM `Response` is one). */
export interface StatusAnswer {
  readonly status: number;
}

/**
 * One file's content URL, kept and renewed by one rule for every page (m6 item 18, A1). A
 * capability URL lives `expiresInSeconds` (at most an hour) and dies with the server process
 * that made it, so a page reading a file for long, or across a restart, needs a new one:
 *
 * - `url()` answers the URL held, asking fdash (`page.fileUrl`) when none is held or it is within
 *   {@link FILE_URL_MARGIN_MS} of its end.
 * - `fetch(request)` runs `request` with that URL. When the answer is 403 or 410, or `request`
 *   rejects while the URL has expired meanwhile, it asks fdash for a new URL and runs `request`
 *   once more, whatever that answers. Any other rejection forgets the URL and rejects, so the
 *   next read (Retry) asks fdash again: a restarted server answers no URL of the old process.
 * - `load(load)` is for an element that reads the URL itself (`<img>`, `<video>`) and cannot see
 *   the status: any failure asks fdash for a new URL and loads once more.
 * - `forget()` drops the URL: the next read asks fdash for a new one.
 */
export interface FileAccess {
  url(): Promise<string>;
  fetch<R extends StatusAnswer>(request: (url: string) => Promise<R>): Promise<R>;
  load<T>(load: (url: string) => Promise<T>): Promise<T>;
  forget(): void;
}

interface Held {
  readonly url: string;
  /** Ms since the epoch from which the URL counts as expired. */
  readonly until: number;
}

/** The {@link FileAccess} of the file at `path`; `now` is the page's clock (`Date.now`). */
export function fileAccess(
  page: Pick<FramePage, "fileUrl">,
  path: FrameFile["path"],
  now: () => number = Date.now,
): FileAccess {
  let held: Held | undefined;
  const expired = (url: Held) => now() >= url.until;
  const current = async (): Promise<Held> => {
    if (held !== undefined && !expired(held)) return held;
    held = undefined;
    const answer = await page.fileUrl(path);
    const asked: Held = {
      url: answer.url,
      until: now() + answer.expiresInSeconds * 1000 - FILE_URL_MARGIN_MS,
    };
    held = asked;
    return asked;
  };
  const renewed = async <T>(used: Held, run: (url: string) => Promise<T>): Promise<T> => {
    if (held === used) held = undefined;
    return run((await current()).url);
  };
  return {
    url: async () => (await current()).url,
    fetch: async <R extends StatusAnswer>(request: (url: string) => Promise<R>): Promise<R> => {
      const used = await current();
      let answer: R;
      try {
        answer = await request(used.url);
      } catch (error) {
        if (expired(used)) return renewed(used, request);
        if (held === used) held = undefined;
        throw error;
      }
      return EXPIRED_STATUSES.has(answer.status) ? renewed(used, request) : answer;
    },
    load: async (load) => {
      const used = await current();
      try {
        return await load(used.url);
      } catch {
        return renewed(used, load);
      }
    },
    forget: () => {
      held = undefined;
    },
  };
}

/** The total size from a `Content-Range` header (`bytes 0-99/1234`); `undefined` when unknown. */
export function contentRangeTotal(contentRange: string | null): number | undefined {
  const match = /^bytes (?:\d+-\d+|\*)\/(\d+)$/.exec(contentRange ?? "");
  return match?.[1] === undefined ? undefined : Number(match[1]);
}
