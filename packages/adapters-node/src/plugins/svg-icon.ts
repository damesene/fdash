/**
 * A plugin's command icon (ADR-0026): an SVG file from the plugin folder, accepted only as a small,
 * static drawing. Validated at the boundary by an allow-list and written out again from what was
 * read, so nothing outside the list reaches a client: shapes and their presentation attributes
 * only; no scripts, styles, links, images, text, entities, comments with content of their own,
 * event attributes or `url(...)` references. The web UI draws it as a CSS mask, never as markup.
 */

/** Largest icon file accepted, in bytes. */
export const MAX_SVG_ICON_BYTES = 8 * 1024;

const ELEMENTS = new Set(["svg", "g", "path", "circle", "ellipse", "rect", "line", "polyline", "polygon"]);

const ATTRIBUTES = new Set([
  "xmlns",
  "aria-hidden",
  "viewBox",
  "width",
  "height",
  "d",
  "cx",
  "cy",
  "r",
  "rx",
  "ry",
  "x",
  "y",
  "x1",
  "y1",
  "x2",
  "y2",
  "points",
  "fill",
  "fill-rule",
  "fill-opacity",
  "clip-rule",
  "stroke",
  "stroke-width",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-miterlimit",
  "stroke-opacity",
  "opacity",
  "transform",
]);

const SVG_NAMESPACE = "http://www.w3.org/2000/svg";

/** Numbers, colours by name or `#hex`, path data and transforms: no `:`, `&`, `<`, quotes or `;`. */
const SAFE_VALUE = /^[A-Za-z0-9 \t\n.,#%()+-]*$/;

const TAG =
  /^<(\/?)([A-Za-z][A-Za-z0-9-]*)((?:\s+[A-Za-z][A-Za-z0-9-]*\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/;
const ATTRIBUTE = /([A-Za-z][A-Za-z0-9-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
const XML_DECLARATION = /^<\?xml\s[^?]*\?>/;
const COMMENT = /^<!--[\s\S]*?-->/;

export type SvgIconResult =
  { readonly ok: true; readonly svg: string } | { readonly ok: false; readonly reason: string };

/** Checks an icon file's bytes and returns its markup rebuilt from the allowed parts. */
export function sanitizeSvgIcon(bytes: Uint8Array): SvgIconResult {
  if (bytes.byteLength > MAX_SVG_ICON_BYTES) {
    return { ok: false, reason: `is larger than ${MAX_SVG_ICON_BYTES} bytes` };
  }
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return { ok: false, reason: "is not UTF-8 text" };
  }
  return rebuild(
    text
      .replace(/^\uFEFF/, "")
      .trim()
      .replace(XML_DECLARATION, ""),
  );
}

function rebuild(source: string): SvgIconResult {
  const fail = (reason: string): SvgIconResult => ({ ok: false, reason });
  const open: string[] = [];
  let out = "";
  let rest = source;
  let rootClosed = false;
  while (rest.length > 0) {
    const space = /^\s+/.exec(rest)?.[0];
    if (space !== undefined) {
      rest = rest.slice(space.length);
      continue;
    }
    const comment = COMMENT.exec(rest)?.[0];
    if (comment !== undefined) {
      rest = rest.slice(comment.length);
      continue;
    }
    if (rootClosed) return fail("has content after the root element");
    if (!rest.startsWith("<")) return fail("contains text; only shapes are allowed");
    const tag = TAG.exec(rest);
    if (tag === null)
      return fail("contains markup that is not a plain element (DOCTYPE, CDATA, instructions)");
    const [whole, closing, name = "", attributes = "", selfClosing] = tag;
    rest = rest.slice(whole.length);
    if (!ELEMENTS.has(name)) return fail(`uses the element <${name}>`);
    if (open.length === 0 && name !== "svg") return fail("does not start with <svg>");
    if (closing === "/") {
      if (open.pop() !== name) return fail(`closes <${name}> that is not open`);
      out += `</${name}>`;
      rootClosed = open.length === 0;
      continue;
    }
    const written = writeAttributes(name, attributes, open.length === 0);
    if (!written.ok) return written;
    if (selfClosing === "/") {
      out += `<${name}${written.svg}/>`;
      rootClosed = open.length === 0;
    } else {
      out += `<${name}${written.svg}>`;
      open.push(name);
    }
  }
  if (out === "") return fail("is empty");
  if (open.length > 0) return fail(`does not close <${open.at(-1) ?? "svg"}>`);
  return { ok: true, svg: out };
}

function writeAttributes(element: string, source: string, root: boolean): SvgIconResult {
  let out = "";
  let namespace = false;
  for (const match of source.matchAll(ATTRIBUTE)) {
    const name = match[1] ?? "";
    const value = match[2] ?? match[3] ?? "";
    if (!ATTRIBUTES.has(name)) return { ok: false, reason: `uses the attribute ${name} on <${element}>` };
    if (name === "xmlns") {
      if (!root || value !== SVG_NAMESPACE) return { ok: false, reason: "declares another namespace" };
      namespace = true;
    } else if (!SAFE_VALUE.test(value) || /url\s*\(/i.test(value)) {
      return { ok: false, reason: `has an unsafe value in ${name} on <${element}>` };
    }
    out += ` ${name}="${value}"`;
  }
  // A mask image needs the namespace to be read as SVG.
  if (root && !namespace) out = ` xmlns="${SVG_NAMESPACE}"${out}`;
  return { ok: true, svg: out };
}
