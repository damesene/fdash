import { FrameCallError, type PageText, TEXT_MATCHES_MAX, type TextMatch } from "@fdash-app/plugin-sdk/web";
import { beforeEach, describe, expect, it } from "vitest";
import { TextSearch } from "./text-search.ts";

type Scan = Parameters<PageText["matches"]>[1];
type Searched = Parameters<PageText["countMatches"]>[0];

/** fdash's search over a text of ASCII, so that bytes are characters; counts in parts. */
class FakeText implements Pick<PageText, "matches" | "countMatches"> {
  content = "";
  partBytes = 10;
  calls: string[] = [];
  /** Fails so many times before it answers. */
  changes = 0;
  /** Holds the answers back until it is called. */
  hold: Promise<void> | undefined;

  matches = async (query: Parameters<PageText["matches"]>[0], options: Scan) => {
    this.calls.push("matches");
    await this.#answer(options.signal);
    const found = this.#all(query).filter(
      ({ byte }) => byte >= (query.from ?? 0) && byte < (query.to ?? Number.POSITIVE_INFINITY),
    );
    const { limit } = query;
    return {
      matches: query.back ? found.reverse().slice(0, limit) : found.slice(0, limit),
      size: this.content.length,
    };
  };

  countMatches = async (query: Searched, options: Scan) => {
    this.calls.push("count");
    options.onProgress?.({ read: 1, of: 2 });
    await this.#answer(options.signal);
    const all = this.#all(query);
    const parts = Array.from({ length: Math.ceil(this.content.length / this.partBytes) }, (_, part) => ({
      byte: part * this.partBytes,
      bytes: this.partBytes,
      matches: all.filter(({ byte }) => Math.floor(byte / this.partBytes) === part).length,
    }));
    return { matches: all.length, parts, size: this.content.length };
  };

  #all({ query, matchCase }: Searched): TextMatch[] {
    return [...this.content.matchAll(new RegExp(query, matchCase ? "g" : "gi"))].map(({ index }) => ({
      byte: index,
      bytes: query.length,
    }));
  }

  async #answer(signal: Scan["signal"]): Promise<void> {
    await this.hold;
    if (signal !== undefined && "aborted" in signal && signal.aborted === true) throw new Error("Aborted");
    if (this.changes === 0) return;
    this.changes -= 1;
    throw new FrameCallError({
      code: "IO_ERROR",
      message: "The file was changed",
      details: { reason: "sourceChanged" },
    });
  }
}

/** Without the separators of thousands, which the language of the machine decides. */
const digits = (outcome: string) => outcome.replace(/[^\da-z]/g, "");

describe("TextSearch", () => {
  let text: FakeText;
  let place: number;
  let shown: number[];
  let said: string[];
  let search: TextSearch;

  beforeEach(() => {
    text = new FakeText();
    text.content = "one two one two ONE two and one";
    place = 0;
    shown = [];
    said = [];
    search = new TextSearch({
      text,
      encoding: () => "utf-8",
      end: () => text.content.length,
      place: (last) => last?.byte ?? place,
      show: async ({ byte }) => shown.push(byte),
    });
    search.onChanged = () => {
      if (said.at(-1) !== search.outcome) said.push(search.outcome);
    };
  });

  const find = async (query: string, matchCase = false) => {
    search.reset({ query, matchCase });
    await search.find();
  };

  it("starts where the reader is, goes on around the ends and says which match it is", async () => {
    place = 9;
    await find("one");
    expect([shown, search.outcome]).toEqual([[16], "3 of 4"]);
    await search.find();
    expect(search.outcome).toBe("4 of 4");
    await search.find();
    expect(search.outcome).toBe("1 of 4");
    await search.find(true);
    expect(search.outcome).toBe("4 of 4");
    await search.find(true);
    expect([shown, search.outcome]).toEqual([[16, 28, 0, 28, 16], "3 of 4"]);
    expect(text.calls.filter((call) => call === "count")).toHaveLength(1);
  });

  it("matches the case when asked, and says when there is nothing", async () => {
    await find("ONE", true);
    expect([shown, search.outcome]).toEqual([[16], "1 of 1"]);
    await find("three");
    expect([search.current, search.outcome, search.isBusy]).toEqual([undefined, "Not found", false]);
  });

  it("goes on from the last match when more is typed", async () => {
    place = 5;
    await find("t");
    await find("two o");
    expect(shown).toEqual([12, 12]);
  });

  it("says only how many there are when too many lie before one in its part", async () => {
    text.content = "x".repeat(TEXT_MATCHES_MAX + 5);
    text.partBytes = text.content.length;
    place = TEXT_MATCHES_MAX - 1;
    await find("x");
    expect(digits(search.outcome)).toBe("10000of10005");
    search.clear();
    place = TEXT_MATCHES_MAX;
    await find("x");
    expect(digits(search.outcome)).toBe("10005found");
  });

  it("counts again when the file has grown", async () => {
    await find("one");
    text.content += " one";
    await search.find();
    expect(search.outcome).toBe("2 of 5");
  });

  it("asks once more when the file was changed meanwhile, then says what is wrong", async () => {
    text.changes = 1;
    await find("one");
    expect(search.outcome).toBe("1 of 4");
    text.changes = 2;
    await find("two");
    expect(search.outcome).toBe("Could not search: The file was changed");
    expect(search.isBusy).toBe(false);
  });

  it("keeps the match when counting is stopped, and does not count it again", async () => {
    let release: () => void = () => undefined;
    search.onChanged = () => {
      // The match is there, counting begins.
      if (search.outcome.startsWith("Counting")) text.hold = new Promise((resolve) => (release = resolve));
    };
    const going = find("one");
    await expect.poll(() => search.outcome).toBe("Counting, 50 %");
    search.stop();
    release();
    await going;
    expect([search.current?.byte, search.outcome, search.isBusy]).toEqual([0, "Found, not counted", false]);
    text.hold = undefined;
    await search.find();
    expect([search.current?.byte, search.outcome]).toEqual([8, "Found, not counted"]);
  });

  it("shows nothing of a search that was cleared", async () => {
    let release: () => void = () => undefined;
    text.hold = new Promise((resolve) => (release = resolve));
    const going = find("one");
    expect(search.isBusy).toBe(true);
    search.clear();
    release();
    await going;
    expect([shown, search.current, search.outcome, search.isBusy]).toEqual([[], undefined, "", false]);
  });
});
