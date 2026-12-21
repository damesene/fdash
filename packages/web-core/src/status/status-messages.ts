/**
 * The messages of the status line (owner decision 2026-12-21): what the app reports (a setting
 * saved, a job that ended, an upload that failed) shows in the status line at the bottom, not in
 * the header. A newer message replaces the older one; an info message goes after
 * `STATUS_INFO_MS`, an error stays until the user acts on it (opens the jobs list from it, or
 * dismisses it). Standing messages (offline, settings that could not load) show while nothing was
 * posted.
 */

/** How long an info message shows before the line returns to its count. */
export const STATUS_INFO_MS = 5000;

export type StatusMessageKind = "info" | "error";

/** A message the app posted, with when (`at`, the injected clock) and a number to tell it apart. */
export interface PostedMessage {
  readonly id: number;
  readonly kind: StatusMessageKind;
  readonly text: string;
  readonly at: number;
}

/** A message that holds while its cause lasts (reconnecting, settings not loaded). */
export interface StandingMessage {
  readonly kind: StatusMessageKind;
  readonly text: string;
}

/** What the status line shows; `dismissible`: a posted error, which a press opens and dismisses. */
export interface StatusLineMessage {
  readonly kind: StatusMessageKind;
  readonly text: string;
  readonly dismissible: boolean;
}

/** Posts a message: it replaces the one shown. */
export function postStatusMessage(
  current: PostedMessage | null,
  kind: StatusMessageKind,
  text: string,
  now: number,
): PostedMessage {
  return { id: (current?.id ?? 0) + 1, kind, text, at: now };
}

/** Dismisses the posted message `id` (a newer one posted meanwhile stays). */
export function dismissStatusMessage(current: PostedMessage | null, id: number): PostedMessage | null {
  return current?.id === id ? null : current;
}

function expired(message: PostedMessage, now: number): boolean {
  return message.kind === "info" && now - message.at >= STATUS_INFO_MS;
}

/** The message the line shows: the posted one while it lasts, else the first standing one. */
export function statusLineMessage(
  posted: PostedMessage | null,
  standing: readonly StandingMessage[],
  now: number,
): StatusLineMessage | null {
  if (posted !== null && !expired(posted, now)) {
    return { kind: posted.kind, text: posted.text, dismissible: posted.kind === "error" };
  }
  const first = standing[0];
  return first === undefined ? null : { kind: first.kind, text: first.text, dismissible: false };
}

/** Milliseconds until the shown info message goes; `undefined`: nothing to wait for. */
export function nextStatusMessageChange(posted: PostedMessage | null, now: number): number | undefined {
  if (posted === null || posted.kind !== "info" || expired(posted, now)) return undefined;
  return posted.at + STATUS_INFO_MS - now;
}
