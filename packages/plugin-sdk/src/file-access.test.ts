import { describe, expect, it } from "vitest";
import { contentRangeTotal, FILE_URL_MARGIN_MS, fileAccess } from "./file-access.ts";

const PATH = { rootId: "media", segments: ["a.pdf"] };

/** A page whose `fileUrl` answers `u1`, `u2`, ... valid for an hour, on a clock the test moves. */
function setup() {
  let clock = 1_000_000;
  const asked: string[] = [];
  const page = {
    fileUrl: async () => {
      const url = `u${String(asked.length + 1)}`;
      asked.push(url);
      return { url, expiresInSeconds: 3600 };
    },
  };
  const access = fileAccess(page, PATH, () => clock);
  return {
    access,
    asked,
    pass: (ms: number) => {
      clock += ms;
    },
  };
}

/** A request that answers each URL with the status `statuses` gives it (200 otherwise). */
function requests(statuses: Readonly<Record<string, number | "network">>) {
  const used: string[] = [];
  const request = async (url: string) => {
    used.push(url);
    const status = statuses[url] ?? 200;
    if (status === "network") throw new TypeError("Failed to fetch");
    return { status };
  };
  return { request, used };
}

describe("fileAccess (one rule for renewing a content URL on every page)", () => {
  it("keeps the URL while it is valid and asks fdash again shortly before it ends", async () => {
    const { access, asked, pass } = setup();
    expect(await access.url()).toBe("u1");
    pass(3600_000 - FILE_URL_MARGIN_MS - 1);
    expect(await access.url()).toBe("u1");
    pass(1);
    expect(await access.url()).toBe("u2");
    expect(asked).toEqual(["u1", "u2"]);
  });

  it("asks for a new URL once when the answer is 403 or 410, and answers the second try", async () => {
    for (const status of [403, 410]) {
      const { access } = setup();
      const { request, used } = requests({ u1: status });
      expect((await access.fetch(request)).status).toBe(200);
      expect(used).toEqual(["u1", "u2"]);
    }
    // Refused again: that answer stands (no loop), and the next read uses the new URL.
    const { access } = setup();
    const { request, used } = requests({ u1: 403, u2: 403 });
    expect((await access.fetch(request)).status).toBe(403);
    expect(used).toEqual(["u1", "u2"]);
  });

  it("passes other answers through without asking again", async () => {
    const { access, asked } = setup();
    const { request } = requests({ u1: 404 });
    expect((await access.fetch(request)).status).toBe(404);
    expect(asked).toEqual(["u1"]);
  });

  it("asks again after a network error only when the URL expired meanwhile", async () => {
    const { access, pass } = setup();
    await access.url();
    let first = true;
    const slow = async (url: string) => {
      if (first) {
        first = false;
        pass(3600_000);
        throw new TypeError("Failed to fetch");
      }
      return { status: 200, url };
    };
    expect(await access.fetch(slow)).toEqual({ status: 200, url: "u2" });

    // A network error with a valid URL (the server is down): rejected, the URL forgotten, so the
    // next read (Retry) asks fdash for a new one (a restarted server answers no old URL).
    const down = setup();
    const { request, used } = requests({ u1: "network" });
    await expect(down.access.fetch(request)).rejects.toThrow("Failed to fetch");
    expect(used).toEqual(["u1"]);
    expect(await down.access.url()).toBe("u2");
  });

  it("loads an element once more with a new URL after any failure (it cannot see the status)", async () => {
    const { access } = setup();
    const loaded: string[] = [];
    const load = async (url: string) => {
      loaded.push(url);
      if (url === "u1") throw new Error("decode failed");
      return url;
    };
    expect(await access.load(load)).toBe("u2");
    expect(loaded).toEqual(["u1", "u2"]);
    const broken = setup();
    await expect(
      broken.access.load(async () => {
        throw new Error("not an image");
      }),
    ).rejects.toThrow("not an image");
    expect(broken.asked).toEqual(["u1", "u2"]);
  });

  it("asks for a new URL after forget", async () => {
    const { access } = setup();
    expect(await access.url()).toBe("u1");
    access.forget();
    expect(await access.url()).toBe("u2");
  });
});

describe("contentRangeTotal", () => {
  it("reads the total size from Content-Range", () => {
    expect(contentRangeTotal("bytes 0-9/1234")).toBe(1234);
    expect(contentRangeTotal("bytes */1234")).toBe(1234);
    expect(contentRangeTotal("bytes 0-9/*")).toBeUndefined();
    expect(contentRangeTotal(null)).toBeUndefined();
  });
});
