/** Following a file that grows: while it is on and the end is in view, the end stays in view. */

import { FileReplaced } from "./file-bytes.ts";

/** How long after an answer the next question is asked. */
export const ASK_EVERY_MS = 1000;
/** A log that is rotated is missing for a moment. */
const MOST_FAILURES = 10;

/** The text as far as following needs it. */
export interface Followed {
  /** The size of the file as far as it is known. */
  readonly end: () => number;
  /** Whether the text is scrolled down to this place, an end the file had. */
  readonly isAt: (end: number) => boolean;
  /** Whether anybody can see the page. */
  readonly isSeen: () => boolean;
  /** Asks for what was added; rejects with {@link FileReplaced} when the file is another one now. */
  readonly refresh: () => Promise<unknown>;
  /** Shows the end; at once when it is near. */
  readonly toEnd: () => Promise<unknown>;
  /** Reads the file from the beginning of its life again and shows its end. */
  readonly startAnew: () => Promise<unknown>;
  readonly tell: (news: string | undefined) => void;
  readonly fail: (error: unknown) => void;
}

export class Follow {
  readonly #followed: Followed;
  #isOn = false;
  #isAsking = false;
  #failures = 0;
  /** Both a read of the text and the question of this class may find a new file. */
  #starting: Promise<void> | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;
  onChanged: (isOn: boolean) => void = () => undefined;

  constructor(followed: Followed) {
    this.#followed = followed;
  }

  get isOn(): boolean {
    return this.#isOn;
  }

  async toggle(): Promise<void> {
    if (this.#isOn) {
      this.#stop();
      return;
    }
    this.#isOn = true;
    this.#failures = 0;
    this.onChanged(true);
    await this.#followed.toEnd();
    await this.#ask();
  }

  /** To be called when another place is in view, or the page is shown or hidden: goes on asking, or pauses. */
  look(): void {
    const isWanted = this.#isOn && this.#followed.isSeen() && this.#followed.isAt(this.#followed.end());
    if (!isWanted) {
      clearTimeout(this.#timer);
      this.#timer = undefined;
    } else if (this.#timer === undefined && !this.#isAsking)
      this.#timer = setTimeout(() => void this.#ask(), ASK_EVERY_MS);
  }

  async #ask(): Promise<void> {
    this.#timer = undefined;
    this.#isAsking = true;
    const end = this.#followed.end();
    try {
      await this.#followed.refresh();
      if (this.#failures > 0) this.#followed.tell(undefined);
      this.#failures = 0;
      // The reader may have scrolled up meanwhile, or switched it off.
      if (this.#isOn && this.#followed.isAt(end)) await this.#followed.toEnd();
    } catch (error) {
      await this.#missed(error);
    }
    this.#isAsking = false;
    this.look();
  }

  async #missed(error: unknown): Promise<void> {
    if (!this.#isOn) return;
    if (error instanceof FileReplaced) {
      await this.#startAnew();
      return;
    }
    this.#failures += 1;
    this.#followed.tell("The file cannot be read at the moment.");
    if (this.#failures < MOST_FAILURES) return;
    this.#stop();
    this.#followed.fail(error);
  }

  /** Another read of the page found that the file is another one; `true` when that is taken care of here. */
  takeReplaced(): boolean {
    if (this.#isOn) void this.#startAnew();
    return this.#isOn;
  }

  #startAnew(): Promise<void> {
    this.#starting ??= this.#followed.startAnew().then(() => {
      this.#starting = undefined;
      this.#followed.tell("The file was started anew.");
      this.look();
    });
    return this.#starting;
  }

  #stop(): void {
    this.#isOn = false;
    clearTimeout(this.#timer);
    this.#timer = undefined;
    this.#followed.tell(undefined);
    this.onChanged(false);
  }
}
