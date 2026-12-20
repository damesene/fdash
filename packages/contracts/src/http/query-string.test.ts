import { describe, expect, it } from "vitest";
import { decodeQuery, encodeQuery } from "./query-string.ts";

describe("query strings", () => {
  it("round-trips any text, plus signs, percent escapes and colons included", () => {
    const params = { path: "/media/a%FFb+c d%3A", hidden: "true" };
    expect(decodeQuery(encodeQuery(params).slice(1))).toEqual(params);
    expect(encodeQuery({ a: undefined })).toBe("");
  });

  it("refuses invalid UTF-8 escapes and repeated keys instead of guessing", () => {
    expect(decodeQuery("path=a%FF")).toBeUndefined();
    expect(decodeQuery("path=a&path=b")).toBeUndefined();
    expect(decodeQuery("path=a+b")).toEqual({ path: "a+b" });
    expect(decodeQuery("__proto__=x&__proto__=y")).toBeUndefined();
    expect(Object.keys(decodeQuery("__proto__=x") ?? {})).toEqual(["__proto__"]);
  });
});
