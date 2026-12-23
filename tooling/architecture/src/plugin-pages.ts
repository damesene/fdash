/**
 * One place for the shared parts of plugins (m6 item 18, A1 and A2), as pure checks over file
 * texts so the tests can prove each fails on a violation:
 *
 * - every plugin page links the SDK's base styles (`fdash-page.css`) after its theme script and
 *   never restyles the base's selectors in its own style element;
 * - every page build uses the SDK's `pageViteConfig`;
 * - a plugin's version lives in its `manifest.json` only (what fdash reads at install and start,
 *   and what a package carries); its `package.json` has none.
 */

/** The selectors of a style sheet's rules, as written there (comments left out). */
export function cssSelectors(css: string): string[] {
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, "");
  return [...withoutComments.matchAll(/([^{}]+)\{[^{}]*\}/g)].flatMap(([, selectors]) =>
    (selectors ?? "")
      .split(",")
      .map((selector) => selector.trim().replace(/\s+/g, " "))
      .filter((selector) => selector !== ""),
  );
}

/** What is wrong with a plugin page's HTML against the base styles' selectors (empty: nothing). */
export function pageViolations(html: string, baseSelectors: readonly string[]): string[] {
  const found: string[] = [];
  const theme = html.indexOf('src="fdash-theme.js"');
  const base = html.search(/<link rel="stylesheet" vite-ignore href="fdash-page\.css" \/>/);
  if (theme < 0) found.push("no theme script fdash-theme.js");
  if (base < 0) found.push("no link to fdash-page.css");
  else if (theme >= 0 && base < theme) found.push("fdash-page.css linked before the theme script");
  const own = [...html.matchAll(/<style>([\s\S]*?)<\/style>/g)].flatMap(([, css]) => cssSelectors(css ?? ""));
  const restyled = new Set(baseSelectors);
  for (const selector of own)
    if (restyled.has(selector)) found.push(`restyles ${selector} of fdash-page.css`);
  return found;
}

/** Whether a page build configuration uses the SDK's `pageViteConfig`. */
export function usesPageViteConfig(config: string): boolean {
  return (
    /import \{[^}]*\bpageViteConfig\b[^}]*\} from "@fdash-app\/plugin-sdk\/vite"/.test(config) &&
    /defineConfig\(\s*pageViteConfig\(/.test(config)
  );
}

/** What is wrong with a plugin's version (empty: nothing): the manifest has it, `package.json` not. */
export function versionViolations(manifest: { readonly version?: unknown }, packageJson: object): string[] {
  const found: string[] = [];
  if (typeof manifest.version !== "string") found.push("manifest.json has no version");
  if ("version" in packageJson) found.push("package.json has a version (manifest.json is the source)");
  return found;
}
