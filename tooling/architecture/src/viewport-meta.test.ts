import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repo = fileURLToPath(new URL("../../../", import.meta.url));

describe("the web page's viewport", () => {
  it("lets the on-screen keyboard shrink the page, so it never covers dialogs and sheets", () => {
    const html = readFileSync(join(repo, "apps/web/index.html"), "utf8");
    const content = /<meta name="viewport" content="([^"]*)"/.exec(html)?.[1] ?? "";
    expect(content.split(",").map((part) => part.trim())).toContain("interactive-widget=resizes-content");
  });
});
