/** A row under the header with a field of its own, opened by a button or a key and closed by Escape or its button. */

export interface PanelElements {
  readonly row: HTMLElement;
  readonly field: HTMLInputElement;
  /** Opens it. */
  readonly opener: HTMLElement;
  readonly closer: HTMLElement;
  /** Says how it goes; a `role="status"`. */
  readonly outcome: HTMLElement;
}

/** The panels of the page, of which one is open at a time. */
export class ToolPanels {
  #open: ToolPanel | undefined;
  readonly #toText: () => void;

  /** `toText` gives the focus back to the text. */
  constructor(toText: () => void) {
    this.#toText = toText;
    // Before fdash hears of it, for which Escape closes the viewer: so this has to be made before `connect`.
    window.addEventListener(
      "keydown",
      (event) => {
        if (this.#open === undefined) return;
        // In a panel Tab goes through its controls; from the text fdash takes it to the other panel.
        if (event.key === "Tab" && !event.ctrlKey && !event.altKey && this.#open.has(event.target)) {
          event.stopImmediatePropagation();
          return;
        }
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopImmediatePropagation();
        this.#open.close();
      },
      true,
    );
  }

  opened(panel: ToolPanel): void {
    if (this.#open !== panel) this.#open?.close();
    this.#open = panel;
  }

  closed(panel: ToolPanel): void {
    if (this.#open !== panel) return;
    this.#open = undefined;
    this.#toText();
  }
}

export class ToolPanel {
  readonly #panels: ToolPanels;
  readonly #elements: PanelElements;
  /** Ends what the panel is doing. */
  onClosed: () => void = () => undefined;
  /** Enter in the field; `isBack` with Shift. */
  onEnter: (typed: string, isBack: boolean) => void = () => undefined;

  constructor(panels: ToolPanels, elements: PanelElements) {
    this.#panels = panels;
    this.#elements = elements;
    elements.opener.addEventListener("click", () => (this.isOpen ? this.close() : this.open()));
    elements.field.addEventListener("keydown", (event) => {
      if (event.key !== "Enter" || event.isComposing) return;
      event.preventDefault();
      this.onEnter(elements.field.value, event.shiftKey);
    });
    elements.closer.addEventListener("click", () => this.close());
  }

  get isOpen(): boolean {
    return !this.#elements.row.hidden;
  }

  has(target: EventTarget | null): boolean {
    return target instanceof Node && this.#elements.row.contains(target);
  }

  open(): void {
    const { row, field, opener } = this.#elements;
    this.#panels.opened(this);
    row.hidden = false;
    opener.setAttribute("aria-expanded", "true");
    field.focus();
    field.select();
  }

  close(): void {
    const { row, opener } = this.#elements;
    if (row.hidden) return;
    row.hidden = true;
    opener.setAttribute("aria-expanded", "false");
    this.say("");
    this.onClosed();
    this.#panels.closed(this);
  }

  say(outcome: string): void {
    const { outcome: element } = this.#elements;
    if (element.textContent !== outcome) element.textContent = outcome;
  }
}
