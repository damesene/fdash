import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { THEME_CSS } from "./styling.ts";
import { resolveColours } from "./theme-tokens.ts";

const repo = fileURLToPath(new URL("../../../", import.meta.url));
const read = (file: string) => readFileSync(join(repo, file), "utf8");
const TITLE_BAR_COLORS = "apps/desktop/src/main/title-bar-colors.ts";

/** The `{ color, symbolColor }` literal of a scheme in the desktop app's title bar colours. */
function titleBarColors(source: string, scheme: "light" | "dark") {
  const found = new RegExp(`${scheme}: \\{ color: "(#[0-9a-f]{6})", symbolColor: "(#[0-9a-f]{6})" \\}`).exec(
    source,
  );
  return { color: found?.[1], symbolColor: found?.[2] };
}

/**
 * The desktop window's buttons start in the header's colours (M6-19): the main process cannot
 * read theme.css, so its copy of `--fd-tabs-bg` and `--fd-fg` is compared with the theme here.
 */
describe("the desktop title bar colours", () => {
  it.each(["light", "dark"] as const)("match the header of theme.css in the %s theme", (scheme) => {
    const colours = resolveColours(read(THEME_CSS), scheme);
    expect(titleBarColors(read(TITLE_BAR_COLORS), scheme)).toEqual({
      color: colours["--fd-tabs-bg"],
      symbolColor: colours["--fd-fg"],
    });
  });
});
