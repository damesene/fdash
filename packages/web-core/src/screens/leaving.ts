import type { CarriedScreen } from "@fdash-app/contracts";
import type { Schedule } from "./outbox.ts";

/** The screen as it goes to another window; without `screen` it is opened there. */
export interface HandedOver {
  readonly screen?: CarriedScreen;
}

interface Waiting {
  readonly leaveFields: () => void;
  readonly settle: (screen: HandedOver | undefined) => void;
}

/** A screen on its way to another window: it waits until the plugin has answered everything, and is kept until that window has it. */
export class Leaving {
  readonly #schedule: Schedule;
  readonly #limitMs: number;
  #waiting: Waiting | undefined;
  #carried: CarriedScreen | undefined;

  constructor(schedule: Schedule, limitMs: number) {
    this.#schedule = schedule;
    this.#limitMs = limitMs;
  }

  /**
   * Waits for {@link goIfSettled}; `undefined`: the limit passed or it was given up. `leaveFields`: what stands in a cell counts when
   * its field is left.
   */
  wait(leaveFields: () => void): Promise<HandedOver | undefined> {
    this.giveUp();
    return new Promise((resolve) => {
      const cancel = this.#schedule(this.#limitMs, () => settle(undefined));
      const settle = (screen: HandedOver | undefined) => {
        cancel();
        this.#waiting = undefined;
        resolve(screen);
      };
      this.#waiting = { leaveFields, settle };
    });
  }

  giveUp(): void {
    this.#waiting?.settle(undefined);
  }

  /** `cut` ends the session in this window and answers what the other one needs. */
  goIfSettled(isSettled: () => boolean, cut: () => CarriedScreen | undefined): void {
    const waiting = this.#waiting;
    if (waiting === undefined || !isSettled()) return;
    waiting.leaveFields();
    // Leaving a field may have said something, or have led here again.
    if (this.#waiting !== waiting || !isSettled()) return;
    const screen = cut();
    this.#carried = screen;
    waiting.settle(screen === undefined ? undefined : { screen });
  }

  /** What was handed over and is not taken yet; it is forgotten here. */
  take(): CarriedScreen | undefined {
    const carried = this.#carried;
    this.#carried = undefined;
    return carried;
  }
}
