import { describe, type Handled, keyed, type Part, type PartOptions } from "./part.ts";
import { defined, flag } from "./wire.ts";

export interface ButtonOptions extends PartOptions {
  /**
   * `primary`: what the user most likely wants; Enter in a field beside it and Ctrl+Enter press it. `danger`: it cannot
   * be taken back.
   */
  readonly style?: "primary" | "danger" | undefined;
  readonly disabled?: boolean | undefined;
  /** Asked before the handler runs: "Delete 3 files?" */
  readonly confirm?: string | undefined;
  /**
   * Keys that press it from anywhere in the screen, by what they mean: `undo` and `redo` as everywhere on the system, `done` is
   * Ctrl+Enter. While one types in a field, undo is the field's.
   */
  readonly shortcut?: "undo" | "redo" | "done" | undefined;
  /** Seldom wanted: it always stands in the menu of its toolbar. */
  readonly rare?: boolean | undefined;
  /** What a screen reader says and a tooltip shows, when the label is only a sign such as "↑". */
  readonly name?: string | undefined;
}

export const inRow = Symbol("inRow");

/** A button by itself or of a row, which has what it says and does in its own list. */
export interface ButtonPart extends Part<"button"> {
  readonly [inRow]: RowButton;
}

interface RowButton {
  readonly says: {
    readonly label: string;
    readonly style?: "primary" | "danger";
    readonly name?: string;
    readonly disabled?: true;
    readonly confirm?: string;
    readonly rare?: true;
  };
  readonly onPress: () => Handled;
}

/** While its handler works the button is busy, and when it fails the reason stands at it. */
export function button(label: string, onPress: () => Handled, options: ButtonOptions = {}): ButtonPart {
  const { style, name, disabled, confirm, rare, shortcut } = options;
  const says = { label, ...defined({ style, name, disabled: flag(disabled), confirm, rare: flag(rare) }) };
  return {
    type: "button",
    ...keyed(options),
    [inRow]: { says, onPress },
    [describe]: (id, to) => {
      to.add({ type: "button", id, ...says, ...defined({ shortcut }), ...to.pressState(label, id) });
      to.listen(id, "press", onPress);
    },
  };
}
