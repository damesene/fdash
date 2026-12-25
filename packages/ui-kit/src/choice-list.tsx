import { type ReactNode, useEffectEvent, useLayoutEffect, useRef } from "react";
import { Button } from "./button.tsx";
import { IconButton } from "./icon-button.tsx";
import { accessibleNameOf, NameText } from "./name-text.tsx";
import { SortableList, type SortableListStrings } from "./sortable-list.tsx";

/** A button at the end of a choice's row (move, remove), named by `label`, showing `icon`. */
export interface ChoiceAction {
  readonly id: string;
  readonly label: string;
  readonly icon: ReactNode;
  readonly disabled?: boolean;
  readonly onSelect: () => void;
}

export interface Choice {
  readonly id: string;
  readonly label: string;
  /** Describes the choice, drawn after its label (`NameText`), e.g. the volume name of a drive. */
  readonly secondary?: string | undefined;
  readonly onSelect: () => void;
  /** Buttons after the choice that act on it (a bookmark's Move up, Move down and Remove). */
  readonly actions?: readonly ChoiceAction[];
}

export interface ChoiceListProps {
  readonly choices: readonly Choice[];
  /** The choices are still loading (`aria-busy`). */
  readonly busy?: boolean;
  /**
   * The user may put the choices in order by dragging (a handle before each, `SortableList`):
   * `onMove(id, toIndex)` hears a drop.
   */
  readonly sort?: {
    readonly onMove: (id: string, toIndex: number) => void;
    readonly strings: SortableListStrings;
  };
}

/**
 * A list of places or items to choose (roots, bookmarks, folders): full-width buttons whose long
 * names wrap, kept apart far enough for their touch hit areas, each optionally followed by icon
 * buttons that act on it. When an action changes the list (a choice moved or removed) and focus
 * got lost with it, focus goes back to that choice's buttons, so the keyboard can go on. With
 * `sort` the user also reorders the choices by dragging their handles.
 */
export function ChoiceList({ choices, busy, sort }: ChoiceListProps) {
  const list = useRef<HTMLDivElement>(null);
  const pressed = useRef<{ readonly choice: string; readonly action: string } | null>(null);

  // What the list holds: its choices in order and which of their actions are enabled.
  const signature = choices
    .map((choice) =>
      [choice.id, ...(choice.actions ?? []).map((a) => (a.disabled === true ? "-" : "+"))].join(" "),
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
    const choice = choices.find((candidate) => candidate.id === last.choice);
    const row = choice === undefined ? -1 : choices.indexOf(choice);
    const target = choice?.actions?.find((action) => action.id === last.action && action.disabled !== true)
      ? last.action
      : choice?.actions?.find((action) => action.disabled !== true)?.id;
    const buttons = element
      .querySelectorAll("li")
      [row]?.querySelectorAll<HTMLButtonElement>("button[data-action]");
    const button = [...(buttons ?? [])].find((candidate) => candidate.dataset.action === target);
    button?.focus();
  });
  useLayoutEffect(() => {
    if (signature !== "") restoreFocus();
  }, [signature]);

  const content = (choice: Choice) => (
    <>
      <Button
        size="item"
        className="min-w-0 flex-1"
        aria-label={
          choice.secondary === undefined ? undefined : accessibleNameOf(choice.label, choice.secondary)
        }
        onClick={choice.onSelect}
      >
        {choice.secondary === undefined ? (
          choice.label
        ) : (
          <NameText text={choice.label} secondary={choice.secondary} />
        )}
      </Button>
      {choice.actions?.map((action) => (
        <IconButton
          key={action.id}
          data-action={action.id}
          label={action.label}
          variant="ghost"
          disabled={action.disabled}
          onClick={() => {
            pressed.current = { choice: choice.id, action: action.id };
            action.onSelect();
          }}
        >
          {action.icon}
        </IconButton>
      ))}
    </>
  );

  return (
    <div ref={list} className="contents">
      {sort === undefined ? (
        <ul
          aria-busy={busy}
          className="m-0 grid list-none gap-1 p-0 coarse:gap-(--fd-control-gap) coarse:py-1"
        >
          {choices.map((choice) => (
            <li key={choice.id} className="flex min-w-0 items-center gap-1 coarse:gap-(--fd-control-gap)">
              {content(choice)}
            </li>
          ))}
        </ul>
      ) : (
        <SortableList
          items={choices.map((choice) => ({ id: choice.id, label: choice.label, content: content(choice) }))}
          onMove={sort.onMove}
          strings={sort.strings}
        />
      )}
    </div>
  );
}
