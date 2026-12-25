import { describe, expect, it } from "vitest";
import { pageScripts, servedBuildProblem } from "./served-build.ts";

const PAGE = `<!doctype html><html><head>
<link rel="icon" href="/icons/favicon.svg" />
<script type="module" crossorigin src="/assets/index-1.js"></script>
<link rel="modulepreload" crossorigin href="/assets/shared-2.js">
<link rel="stylesheet" crossorigin href="/assets/shared-3.css">
</head></html>`;

const serving = (files: Readonly<Record<string, string>>) => (url: string) => {
  const text = files[new URL(url).pathname];
  return text === undefined ? Promise.reject(new Error(`${url} answered 404`)) : Promise.resolve(text);
};
const problem = (files: Readonly<Record<string, string>>, build = "abc123") =>
  servedBuildProblem("http://127.0.0.1:8080/", build, serving({ "/": PAGE, ...files }));

describe("the build a server's web app was made as", () => {
  it("counts the page's scripts and preloaded modules, and nothing else", () => {
    expect(pageScripts(PAGE)).toEqual(["/assets/index-1.js", "/assets/shared-2.js"]);
  });

  it("is found in whichever script carries it", async () => {
    expect(await problem({ "/assets/index-1.js": 'v="abc123"', "/assets/shared-2.js": "" })).toBeUndefined();
    expect(await problem({ "/assets/index-1.js": "", "/assets/shared-2.js": 'v="abc123"' })).toBeUndefined();
  });

  it("is a problem when no script carries it, also when another file does", async () => {
    const files = {
      "/assets/index-1.js": 'v="dev"',
      "/assets/shared-2.js": "",
      "/assets/shared-3.css": "abc123",
    };
    expect(await problem(files)).toBe(
      "The web bundle does not carry build abc123 in any of /assets/index-1.js, /assets/shared-2.js",
    );
  });

  it("is a problem without a script, without a build and with a script that is not served", async () => {
    expect(await problem({ "/": "<html></html>" })).toBe("http://127.0.0.1:8080/ loads no script");
    expect(await problem({ "/assets/index-1.js": "", "/assets/shared-2.js": "" }, "")).toContain("No build");
    await expect(problem({ "/assets/index-1.js": "abc123" })).rejects.toThrow("404");
  });
});
