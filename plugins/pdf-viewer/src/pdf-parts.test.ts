import { fileAccess } from "@fdash-app/plugin-sdk/web";
import { describe, expect, it } from "vitest";
import { type FetchBytes, readPart } from "./pdf-parts.ts";

const PATH = { rootId: "media", segments: ["guide.pdf"] };
const HOUR = 3_600_000;

/** A page handing out numbered URLs, each valid for an hour. */
function page() {
  let issued = 0;
  return {
    issued: () => issued,
    fileUrl: async () => {
      issued += 1;
      return { url: `u${String(issued)}`, expiresInSeconds: HOUR / 1000 };
    },
  };
}

/** A server answering `answer(url)` and recording the URLs and ranges asked. */
function server(answer: (url: string) => { status: number; body?: number[]; contentRange?: string }) {
  const asked: string[] = [];
  const fetchBytes: FetchBytes = async (url, init) => {
    asked.push(`${url} ${init.headers.Range ?? ""}`);
    const { status, body = [], contentRange } = answer(url);
    return {
      status,
      ok: status >= 200 && status < 300,
      headers: { get: (name: string) => (name === "content-range" ? (contentRange ?? null) : null) },
      arrayBuffer: async () => new Uint8Array(body).buffer,
    };
  };
  return { asked, fetchBytes };
}

describe("readPart (the PDF viewer's reads, through the SDK's file URL rule)", () => {
  it("reads a range and the file's size from Content-Range", async () => {
    const pages = page();
    const { asked, fetchBytes } = server(() => ({
      status: 206,
      body: [1, 2],
      contentRange: "bytes 0-1/900",
    }));
    const part = await readPart(
      fileAccess(pages, PATH, () => 0),
      0,
      2,
      fetchBytes,
    );
    expect(part).toEqual({ bytes: new Uint8Array([1, 2]), total: 900, whole: false });
    expect(asked).toEqual(["u1 bytes=0-1"]);
  });

  it("asks fdash for a new URL when the server refuses an expired one, and reads again once", async () => {
    const pages = page();
    const { asked, fetchBytes } = server((url) =>
      url === "u1" ? { status: 403 } : { status: 206, body: [7], contentRange: "bytes 10-10/20" },
    );
    const part = await readPart(
      fileAccess(pages, PATH, () => 0),
      10,
      11,
      fetchBytes,
    );
    expect(part.bytes).toEqual(new Uint8Array([7]));
    expect(asked).toEqual(["u1 bytes=10-10", "u2 bytes=10-10"]);
  });

  it("renews a URL about to expire before reading mid-document", async () => {
    let now = 0;
    const pages = page();
    const access = fileAccess(pages, PATH, () => now);
    const { asked, fetchBytes } = server(() => ({ status: 206, body: [1], contentRange: "bytes 0-0/9" }));
    await readPart(access, 0, 1, fetchBytes);
    now = HOUR - 10_000;
    await readPart(access, 5, 6, fetchBytes);
    expect(asked).toEqual(["u1 bytes=0-0", "u2 bytes=5-5"]);
  });

  it("takes a whole answer (no ranges) as the file, past the end as empty, and rejects other failures", async () => {
    const access = () => fileAccess(page(), PATH, () => 0);
    const whole = server(() => ({ status: 200, body: [1, 2, 3] }));
    expect(await readPart(access(), 0, 2, whole.fetchBytes)).toEqual({
      bytes: new Uint8Array([1, 2, 3]),
      total: 3,
      whole: true,
    });
    const empty = server(() => ({ status: 416 }));
    expect(await readPart(access(), 0, 2, empty.fetchBytes)).toEqual({
      bytes: new Uint8Array(),
      total: 0,
      whole: true,
    });
    const missing = server(() => ({ status: 404 }));
    await expect(readPart(access(), 0, 2, missing.fetchBytes)).rejects.toThrow("HTTP 404");
  });
});
