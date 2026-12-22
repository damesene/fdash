/**
 * The page address of a folder (owner decisions 2026-12-20, brief 11.12): the app's page with the
 * folder's text form (brief 5.1) in the `path` query parameter, `/?path=/media/Deep/level%201`;
 * the roots overview is the bare page `/`. A query parameter, not a URL path, because reverse
 * proxies may merge the `//` of a path in a mount; the page itself is the only route the server
 * needs. Addresses are absolute from `/`: the app is served at the root of its origin (v1 has no
 * path prefix; the build sets no `base`).
 *
 * The text form already escapes `%`, `/` and `:` inside names, so URL-encoding it once more keeps
 * every name (spaces, `#`, `&`, `+`, `%`, Unicode, bytes that are not UTF-8) lossless; `/`, `:`
 * and `@` stay readable, as a query allows them.
 */
import { formatPathText, ROOTS_TEXT } from "@fdash-app/contracts";
import type { TabLocation } from "../workspace/workspace-state.ts";

/** The query parameter that names the folder. */
export const PATH_PARAM = "path";

/** The address that shows `location`. */
export function addressOf(location: TabLocation): string {
  if (location === null) return "/";
  return `/?${PATH_PARAM}=${encodeText(formatPathText(location))}`;
}

/**
 * Whether an address names a folder with the `path` parameter. A bare page address names none: a
 * reload of the roots overview, or the app opened from its start page; the workspace restored on
 * the device then stays as it is (`NavigationController`).
 */
export function addressNamesFolder(address: string): boolean {
  const value = pathParam(address);
  return value !== undefined && value !== "";
}

/**
 * The text form an address names: `/` for the roots overview (an address without the parameter),
 * or `undefined` when the parameter's escapes are not valid. Other query parameters are ignored.
 * The text still has to be parsed by the core, which knows whether it is a folder.
 */
export function pathTextOfAddress(address: string): string | undefined {
  const value = pathParam(address);
  if (value === undefined || value === "") return ROOTS_TEXT;
  try {
    // `+` is a space in a query; the address itself writes `%2B` for a plus, so this only helps
    // addresses other tools re-encoded.
    return decodeURIComponent(value.replaceAll("+", " "));
  } catch {
    return undefined;
  }
}

/** The raw (still encoded) value of the first `path` parameter of an address, if it has one. */
function pathParam(address: string): string | undefined {
  const query = address.split("#", 1)[0]?.split("?").slice(1).join("?") ?? "";
  const prefix = `${PATH_PARAM}=`;
  return query
    .split("&")
    .find((pair) => pair.startsWith(prefix))
    ?.slice(prefix.length);
}

function encodeText(text: string): string {
  return encodeURIComponent(text).replaceAll("%2F", "/").replaceAll("%3A", ":").replaceAll("%40", "@");
}
