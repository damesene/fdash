/**
 * The messages of the status line (owner decision 2026-12-21): what the app reports (a setting
 * saved, a job that ended, an upload that failed) shows in the status line at the bottom, not in
 * the header. A newer message replaces the older one; an info message goes after
 * `STATUS_INFO_MS` (one with an action, such as Undo, `STATUS_ACTION_MS`), an error stays until the user acts on it (opens the jobs list from it, or
 * dismisses it). Standing messages (offline, settings that could not load) show while nothing was
 * posted.
 */

/** How long an info message shows before the line returns to its count. */
export const STATUS_INFO_MS = 5000;

/** How long an info message with an action (Undo) shows: long enough to reach its button. */
export const STATUS_ACTION_MS = 10_000;

export type StatusMessageKind = "info" | "error";

/**
 * A button on a message (Undo after opening a tab set, owner decision 2026-12-22): its visible
 * text, which also names it, and the command it runs by id. The command reports what it did with a
 * message of its own, which replaces this one.
 */
export interface StatusMessageAction {
  readonly label: string;
  readonly commandId: string;
}

/** A message the app posted, with when (`at`, the injected clock) and a number to tell it apart. */
export interface PostedMessage {
  readonly id: number;
  readonly kind: StatusMessageKind;
  readonly text: string;
  readonly at: number;
  readonly action?: StatusMessageAction;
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
  /** A posted message's button, while it shows. */
  readonly action?: StatusMessageAction;
}

/** Posts a message: it replaces the one shown. */
export function postStatusMessage(
  current: PostedMessage | null,
  kind: StatusMessageKind,
  text: string,
  now: number,
  action?: StatusMessageAction,
): PostedMessage {
  return { id: (current?.id ?? 0) + 1, kind, text, at: now, ...(action === undefined ? {} : { action }) };
}

/** Dismisses the posted message `id` (a newer one posted meanwhile stays). */
export function dismissStatusMessage(current: PostedMessage | null, id: number): PostedMessage | null {
  return current?.id === id ? null : current;
}

function lifetime(message: PostedMessage): number {
  return message.action === undefined ? STATUS_INFO_MS : STATUS_ACTION_MS;
}

function expired(message: PostedMessage, now: number): boolean {
  return message.kind === "info" && now - message.at >= lifetime(message);
}

/** The message the line shows: the posted one while it lasts, else the first standing one. */
export function statusLineMessage(
  posted: PostedMessage | null,
  standing: readonly StandingMessage[],
  now: number,
): StatusLineMessage | null {
  if (posted !== null && !expired(posted, now)) {
    return {
      kind: posted.kind,
      text: posted.text,
      dismissible: posted.kind === "error",
      ...(posted.action === undefined ? {} : { action: posted.action }),
    };
  }
  const first = standing[0];
  return first === undefined ? null : { kind: first.kind, text: first.text, dismissible: false };
}

/** Milliseconds until the shown info message goes; `undefined`: nothing to wait for. */
export function nextStatusMessageChange(posted: PostedMessage | null, now: number): number | undefined {
  if (posted === null || posted.kind !== "info" || expired(posted, now)) return undefined;
  return posted.at + lifetime(posted) - now;
}
