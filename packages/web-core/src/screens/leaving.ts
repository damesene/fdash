import type { TabLuggage } from "@fdash-app/contracts";
import type { OpenDialogs } from "../plugins/open-dialogs.ts";
import type { Schedule } from "./outbox.ts";

/** The screen as it goes to another window: its session, or what one that ended left; without both it is opened there. */
export type HandedOver = Pick<TabLuggage, "screen" | "typed">;

/** What a screen waits for before it leaves its window. */
export interface HandOver {
  /** Takes the focus out of a field of the screen: what stands in a cell counts then. */
  readonly leaveFields: () => void;
  /** A tab does not leave from under a dialog of its plugin. */
  readonly dialogs: Pick<OpenDialogs, "isNone" | "subscribe" | "whenNone">;
}

/** A screen that was cut off in this window. */
export interface Cut {
  readonly handed: HandedOver;
  /** The other window did not take it: it goes on here. */
  readonly goBack: () => void;
}

interface Waiting extends HandOver {
  readonly settle: (screen: HandedOver | undefined) => void;
}

/** A screen on its way to another window: it waits until the plugin has answered everything, and is kept until that window has it. */
export class Leaving {
  readonly #schedule: Schedule;
  readonly #limitMs: number;
  #waiting: Waiting | undefined;
  #cut: Cut | undefined;

  constructor(schedule: Schedule, limitMs: number) {
    this.#schedule = schedule;
    this.#limitMs = limitMs;
  }

  /** It was handed over, and nobody has said yet whether it was taken. */
  get isAway(): boolean {
    return this.#cut !== undefined;
  }

  /** Waits for {@link goIfSettled}, which `goOn` calls; `undefined`: the limit passed or it was given up. */
  wait(how: HandOver, goOn: () => void): Promise<HandedOver | undefined> {
    this.giveUp();
    return new Promise((resolve) => {
      const cancel = this.#schedule(this.#limitMs, () => settle(undefined));
      const stop = how.dialogs.subscribe(goOn);
      const settle = (screen: HandedOver | undefined) => {
        cancel();
        stop();
        this.#waiting = undefined;
        resolve(screen);
      };
      this.#waiting = { ...how, settle };
    });
  }

  giveUp(): void {
    this.#waiting?.settle(undefined);
  }

  /** `cut` ends the session in this window and answers what the other one needs. */
  goIfSettled(isSettled: () => boolean, cut: () => Cut): void {
    const waiting = this.#waiting;
    if (waiting === undefined || !waiting.dialogs.isNone || !isSettled()) return;
    waiting.leaveFields();
    // Leaving a field may have said something, or have led here again.
    if (this.#waiting !== waiting || !isSettled()) return;
    this.#cut = cut();
    waiting.settle(this.#cut.handed);
  }

  /** What was handed over and is not taken yet; it is forgotten here. */
  take(): Cut | undefined {
    const cut = this.#cut;
    this.#cut = undefined;
    return cut;
  }
}
