import { type ReactNode, useEffectEvent, useLayoutEffect, useRef } from "react";
import { Button } from "./button.tsx";
import { IconButton } from "./icon-button.tsx";

/** A button at the end of a choice's row (move, remove), named by `label`, showing `icon`. */
export interface ChoiceAction {
  readonly key: string;
  readonly label: string;
  readonly icon: ReactNode;
  readonly disabled?: boolean;
  readonly onSelect: () => void;
}

export interface Choice {
  readonly key: string;
  readonly label: string;
  readonly onSelect: () => void;
  /** Buttons after the choice that act on it (a bookmark's Move up, Move down and Remove). */
  readonly actions?: readonly ChoiceAction[];
}

export interface ChoiceListProps {
  readonly choices: readonly Choice[];
  /** The choices are still loading (`aria-busy`). */
  readonly busy?: boolean;
}

/**
 * A list of places or items to choose (roots, bookmarks, folders): full-width buttons whose long
 * names wrap, kept apart far enough for their touch hit areas, each optionally followed by icon
 * buttons that act on it. When an action changes the list (a choice moved or removed) and focus
 * got lost with it, focus goes back to that choice's buttons, so the keyboard can go on.
 */
export function ChoiceList({ choices, busy }: ChoiceListProps) {
  const list = useRef<HTMLUListElement>(null);
  const pressed = useRef<{ readonly choice: string; readonly action: string } | null>(null);

  // What the list holds: its choices in order and which of their actions are enabled.
  const signature = choices
    .map((choice) =>
      [choice.key, ...(choice.actions ?? []).map((a) => (a.disabled === true ? "-" : "+"))].join(" "),
    )
    .join("\n");
  const restoreFocus = useEffectEvent(() => {
    const last = pressed.current;
    const element = list.current;
    if (last === null || element === null) return;
    pressed.current = null;
    const document = element.ownerDocument;
    const active = document.activeElement;
    // A button that became disabled (Move up on the new first row) keeps no keyboard focus.
    const lost =
      active === null ||
      active === document.body ||
      !active.isConnected ||
      (active instanceof HTMLButtonElement && active.disabled);
    if (!lost) return;
    const choice = choices.find((candidate) => candidate.key === last.choice);
    const row = choice === undefined ? -1 : choices.indexOf(choice);
    const target = choice?.actions?.find((action) => action.key === last.action && action.disabled !== true)
      ? last.action
      : choice?.actions?.find((action) => action.disabled !== true)?.key;
    const buttons = element.children[row]?.querySelectorAll<HTMLButtonElement>("button[data-action]");
    const button = [...(buttons ?? [])].find((candidate) => candidate.dataset.action === target);
    button?.focus();
  });
  useLayoutEffect(() => {
    if (signature !== "") restoreFocus();
  }, [signature]);

  return (
    <ul
      ref={list}
      aria-busy={busy}
      className="m-0 grid list-none gap-1 p-0 coarse:gap-(--fd-control-gap) coarse:py-1"
    >
      {choices.map((choice) => (
        <li key={choice.key} className="flex min-w-0 items-center gap-1 coarse:gap-(--fd-control-gap)">
          <Button size="item" className="min-w-0 flex-1" onClick={choice.onSelect}>
            {choice.label}
          </Button>
          {choice.actions?.map((action) => (
            <IconButton
              key={action.key}
              data-action={action.key}
              label={action.label}
              variant="ghost"
              disabled={action.disabled}
              onClick={() => {
                pressed.current = { choice: choice.key, action: action.key };
                action.onSelect();
              }}
            >
              {action.icon}
            </IconButton>
          ))}
        </li>
      ))}
    </ul>
  );
}
