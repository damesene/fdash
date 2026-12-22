import { describe, expect, it } from "vitest";
import { networkAllows } from "./task-http.ts";

const allows = (url: string, allowlist: readonly string[]) => networkAllows(new URL(url), allowlist);

describe("networkAllows (brief 8.8)", () => {
  it("allows the listed hosts on their scheme's default port", () => {
    expect(allows("https://api.themoviedb.org/3/search", ["api.themoviedb.org"])).toBe(true);
    expect(allows("http://API.TheMovieDB.org/", ["api.themoviedb.org"])).toBe(true);
    expect(allows("https://api.themoviedb.org:8443/", ["api.themoviedb.org"])).toBe(false);
    expect(allows("https://themoviedb.org/", ["api.themoviedb.org"])).toBe(false);
    expect(allows("https://api.themoviedb.org.evil.example/", ["api.themoviedb.org"])).toBe(false);
  });

  it("allows a listed port only on that port", () => {
    expect(allows("http://127.0.0.1:8099/x", ["127.0.0.1:8099"])).toBe(true);
    expect(allows("http://127.0.0.1:8098/x", ["127.0.0.1:8099"])).toBe(false);
    expect(allows("http://127.0.0.1/x", ["127.0.0.1:8099"])).toBe(false);
  });

  it("allows subdomains for a wildcard entry, not the domain itself", () => {
    expect(allows("https://image.tmdb.org/a.jpg", ["*.tmdb.org"])).toBe(true);
    expect(allows("https://a.b.tmdb.org/a.jpg", ["*.tmdb.org"])).toBe(true);
    expect(allows("https://tmdb.org/a.jpg", ["*.tmdb.org"])).toBe(false);
    expect(allows("https://eviltmdb.org/a.jpg", ["*.tmdb.org"])).toBe(false);
  });

  it("refuses other schemes, credentials in the URL and an empty allowlist", () => {
    expect(allows("ftp://api.themoviedb.org/", ["api.themoviedb.org"])).toBe(false);
    expect(allows("file:///etc/passwd", ["api.themoviedb.org"])).toBe(false);
    expect(allows("https://user:pw@api.themoviedb.org/", ["api.themoviedb.org"])).toBe(false);
    expect(allows("https://api.themoviedb.org/", [])).toBe(false);
  });
});
