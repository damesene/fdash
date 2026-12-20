/**
 * The page address of a folder (owner decision 2026-12-20, brief 11.12): `/files` followed by the
 * folder's text form (brief 5.1) with each `/`-separated piece URL-encoded, `/files/` for the roots
 * overview. The text form already escapes `%`, `/` and `:` inside names, so encoding its pieces
 * once more keeps every name (spaces, `#`, `?`, `%`, Unicode, bytes that are not UTF-8) lossless.
 */
import { formatPathText, ROOTS_TEXT } from "@fdash/contracts";
import type { TabLocation } from "../workspace/workspace-state.ts";

/** The prefix of folder addresses; it keeps them apart from `/api`, `/assets` and the app's files. */
export const FILES_PREFIX = "/files";

/** The address that shows `location`. */
export function addressOf(location: TabLocation): string {
  const text = location === null ? ROOTS_TEXT : formatPathText(location);
  return `${FILES_PREFIX}${text.split("/").map(encodePiece).join("/")}`;
}

/**
 * The text form an address names (`/` for the roots overview), or `undefined` when the address is
 * not a folder address (another path of the app, or an escape that is not valid). The text still
 * has to be parsed by the core, which knows whether it is a folder.
 */
export function pathTextOfAddress(address: string): string | undefined {
  if (address !== FILES_PREFIX && !address.startsWith(`${FILES_PREFIX}/`)) return undefined;
  const rest = address.slice(FILES_PREFIX.length);
  if (rest === "" || rest === "/") return ROOTS_TEXT;
  try {
    return rest.split("/").map(decodeURIComponent).join("/");
  } catch {
    return undefined;
  }
}

/** URL-encodes one piece of the text form; `:` and `@` may stay as they are in a URL path. */
function encodePiece(piece: string): string {
  return encodeURIComponent(piece).replaceAll("%3A", ":").replaceAll("%40", "@");
}
