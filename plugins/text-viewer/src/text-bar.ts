/** The scrollbar of a large file: it stands for all of it, not only for the part that is loaded. Places are bytes. */

/** What of the file is seen. */
export interface Seen {
  /** The first byte in view. */
  readonly top: number;
  /** The byte behind the last one in view. */
  readonly bottom: number;
  /** The first byte of the text and the one behind its last. */
  readonly start: number;
  readonly end: number;
}

/** How far through the file it is: exactly 0 at its beginning and 1 at its end. */
export function positionOf({ top, bottom, start, end }: Seen): number {
  const over = Math.max(0, top - start);
  const under = Math.max(0, end - bottom);
  return over + under === 0 ? 0 : over / (over + under);
}

/** The place to show for a position: `fraction` of the file at the same fraction of the view, which is {@link positionOf} backwards. */
export function targetOf(position: number, { start, end }: Pick<Seen, "start" | "end">) {
  const fraction = Math.max(0, Math.min(1, position));
  return { byte: Math.round(start + fraction * (end - start)), fraction };
}

/** Where the thumb lies in its track, in pixels, and back. */
export const thumbTop = (position: number, track: number, thumb: number) =>
  position * Math.max(0, track - thumb);
export function positionAt(top: number, track: number, thumb: number): number {
  return track <= thumb ? 0 : Math.max(0, Math.min(1, top / (track - thumb)));
}

const HELD_FIRST_MS = 400;
const HELD_NEXT_MS = 80;

export interface BarElements {
  /** `role="scrollbar"`: the track. */
  readonly bar: HTMLElement;
  readonly thumb: HTMLElement;
  /** Says beside the thumb where it is while it is dragged. */
  readonly label: HTMLElement;
}

export interface BarActions {
  /** The thumb was dragged to a position; called for each move. */
  readonly onDrag: (position: number) => void;
  /** The thumb was let go. */
  readonly onDrop: () => void;
  /** The bar was pressed over (-1) or under (1) the thumb: one page. */
  readonly onPage: (direction: -1 | 1) => void;
  /** What a position is called: `43 %, 215 MiB`. */
  readonly nameOf: (position: number) => string;
}

export class TextBar {
  readonly #elements: BarElements;
  readonly #actions: BarActions;
  #position = 0;
  /** Where in the thumb it is held; `undefined` when it is not. */
  #heldAt: number | undefined;
  #pressed: ReturnType<typeof setTimeout> | undefined;

  constructor(elements: BarElements, actions: BarActions) {
    this.#elements = elements;
    this.#actions = actions;
    const { bar, thumb } = elements;
    // The text keeps the focus and its selection.
    bar.addEventListener("mousedown", (event) => event.preventDefault());
    bar.addEventListener("pointerdown", (event) => {
      if (event.button !== 0) return;
      bar.setPointerCapture(event.pointerId);
      const box = thumb.getBoundingClientRect();
      if (event.target === thumb) this.#hold(event.clientY - box.top);
      else this.#pageTo(event.clientY, event.clientY < box.top ? -1 : 1, HELD_FIRST_MS);
    });
    bar.addEventListener("pointermove", (event) => {
      if (this.#heldAt !== undefined) this.#drag(event.clientY - this.#heldAt);
    });
    for (const end of ["pointerup", "pointercancel"] as const) bar.addEventListener(end, () => this.#letGo());
  }

  get isHeld(): boolean {
    return this.#heldAt !== undefined;
  }

  /** Shows where the text is; while the thumb is held it stays under the pointer. */
  show(seen: Seen): void {
    if (this.isHeld) return;
    this.#place(positionOf(seen));
  }

  #place(position: number): void {
    this.#position = position;
    const { bar, thumb } = this.#elements;
    const name = this.#actions.nameOf(position);
    bar.setAttribute("aria-valuenow", String(Math.round(position * 100)));
    bar.setAttribute("aria-valuetext", name);
    bar.style.setProperty("--top", `${String(thumbTop(position, bar.clientHeight, thumb.offsetHeight))}px`);
  }

  #hold(at: number): void {
    this.#heldAt = at;
    this.#elements.bar.classList.add("held");
    this.#showLabel();
  }

  #drag(clientY: number): void {
    const { bar, thumb } = this.#elements;
    this.#place(positionAt(clientY - bar.getBoundingClientRect().top, bar.clientHeight, thumb.offsetHeight));
    this.#showLabel();
    this.#actions.onDrag(this.#position);
  }

  #showLabel(): void {
    this.#elements.label.textContent = this.#actions.nameOf(this.#position);
    this.#elements.label.hidden = false;
  }

  #pageTo(clientY: number, direction: -1 | 1, wait: number): void {
    const box = this.#elements.thumb.getBoundingClientRect();
    // Held, it goes on until the thumb is under the pointer.
    if (direction === -1 ? clientY >= box.top : clientY <= box.bottom) return;
    this.#actions.onPage(direction);
    this.#pressed = setTimeout(() => this.#pageTo(clientY, direction, HELD_NEXT_MS), wait);
  }

  #letGo(): void {
    clearTimeout(this.#pressed);
    if (this.#heldAt === undefined) return;
    this.#heldAt = undefined;
    this.#elements.bar.classList.remove("held");
    this.#elements.label.hidden = true;
    this.#actions.onDrop();
  }
}
