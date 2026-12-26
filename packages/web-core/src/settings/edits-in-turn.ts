import {
  type SettingsEdit,
  type SettingsTarget,
  type UserSettingsChange,
  withChange,
} from "./settings-sets.ts";
import type { StoredUserSettings } from "./stored-user-settings.ts";

/** An edit that depends on the one before it, and what its save has to tell. */
export interface EditInTurn {
  /** What to save: this edit, after those handed over to it. */
  readonly edit: SettingsEdit;
  /** It is on its way (again). */
  readonly started: () => void;
  /** It has ended; to be told before the next save is sent. */
  readonly ended: (stored: boolean) => void;
}

interface Turn {
  edits: readonly SettingsEdit[];
  /** The one made while this one was on its way. */
  next: Turn | null;
}

/**
 * Edits that say how to change what is there (move an item down), so each must be made exactly once, in order. Saves
 * run one after the other, so each finds the one before it stored. One that fails is handed over to the next, which
 * the user made on top of it, and is made there first; without a next one it stays what it is, to be tried again.
 */
export function editsInTurn(target: SettingsTarget): (edit: SettingsEdit) => EditInTurn {
  let newest: Turn | null = null;
  return (edit) => {
    const turn: Turn = { edits: [edit], next: null };
    return {
      edit: (latest) => madeInOrder(turn.edits, latest, target),
      started: () => {
        if (newest !== null && newest !== turn) newest.next = turn;
        newest = turn;
      },
      ended: (stored) => {
        const { next } = turn;
        if (!stored && next !== null) {
          next.edits = [...turn.edits, ...next.edits];
          turn.edits = [];
        }
        turn.next = null;
        if (newest === turn) newest = null;
      },
    };
  };
}

/** The edits as one change, each made on what the ones before it leave. */
function madeInOrder(
  edits: readonly SettingsEdit[],
  latest: StoredUserSettings,
  target: SettingsTarget,
): UserSettingsChange {
  let stored = latest;
  let all: UserSettingsChange = {};
  for (const edit of edits) {
    const change = typeof edit === "function" ? edit(stored) : edit;
    stored = withChange(stored, target, change);
    all = { ...all, ...change };
  }
  return all;
}
