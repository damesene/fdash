/**
 * Which build the web app of a running fdash is: the bundle carries the build's version, but in which of its
 * files is the bundler's choice (two pages share a chunk), so every script the page loads counts.
 */

/** A script or a preloaded module of the page. */
const LOADED = /<(?:script|link)\b[^>]*>/g;

/** The addresses of the scripts a page loads: its `<script src>` and `<link rel="modulepreload">`. */
export function pageScripts(html: string): readonly string[] {
  const found = (html.match(LOADED) ?? []).flatMap((tag) => {
    if (tag.startsWith("<link") && attribute(tag, "rel") !== "modulepreload") return [];
    return attribute(tag, tag.startsWith("<link") ? "href" : "src") ?? [];
  });
  return [...new Set(found)];
}

function attribute(tag: string, name: string): string | undefined {
  return new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1];
}

/** Why the page at `url` is not of the build `build`; `undefined` when one of its scripts carries it. */
export async function servedBuildProblem(
  url: string,
  build: string,
  read: (url: string) => Promise<string>,
): Promise<string | undefined> {
  if (build === "") return "No build was named: this check would prove nothing";
  const scripts = pageScripts(await read(url));
  if (scripts.length === 0) return `${url} loads no script`;
  const texts = await Promise.all(scripts.map((script) => read(new URL(script, url).href)));
  if (texts.some((text) => text.includes(build))) return undefined;
  return `The web bundle does not carry build ${build} in any of ${scripts.join(", ")}`;
}
