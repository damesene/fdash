import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { architectureDocViolations, MAX_LINE_LENGTH, MAX_LINES } from "./architecture-doc.ts";

/** The architecture overview stays an overview; details go to topic files (B6). */

const repo = fileURLToPath(new URL("../../../", import.meta.url));
const overview = readFileSync(join(repo, "docs/architecture.md"), "utf8");
const topics = readdirSync(join(repo, "docs/architecture")).filter((name) => name.endsWith(".md"));

describe("architecture overview (docs/architecture.md)", () => {
  it(`stays within ${MAX_LINES} lines of at most ${MAX_LINE_LENGTH} characters and links every topic file`, () => {
    expect(
      architectureDocViolations(overview, topics, (file) => existsSync(join(repo, "docs", file))),
    ).toEqual([]);
  });

  it("fails on an overview that grows, a long table row, a topic file it does not link and a broken link", () => {
    const long = `| \`web-core\` | ${"detail, ".repeat(60)} |`;
    const grown = [
      "# Architecture",
      ...Array.from({ length: MAX_LINES }, () => "text"),
      long,
      "[x](architecture/gone.md)",
    ];
    expect(
      architectureDocViolations(grown.join("\n"), ["layouts.md"], (file) => file !== "architecture/gone.md"),
    ).toEqual([
      `docs/architecture.md has ${MAX_LINES + 3} lines; the budget is ${MAX_LINES}: move details into a topic file`,
      `docs/architecture.md:${MAX_LINES + 2}: ${long.length} characters; details belong in a topic file`,
      "docs/architecture.md does not link architecture/layouts.md",
      "docs/architecture.md links architecture/gone.md, which does not exist",
    ]);
  });
});
