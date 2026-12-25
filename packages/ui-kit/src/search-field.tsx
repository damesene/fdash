import { type KeyboardEvent, useEffect, useRef } from "react";
import { cn } from "./cn.ts";
import { EMBEDDED_HOST, EmbeddedButton } from "./embedded-button.tsx";
import { Input } from "./form.tsx";
import { Icon } from "./icons.tsx";

export interface SearchFieldProps {
  /** The field's accessible name ("Filter"). */
  readonly label: string;
  readonly value: string;
  /** The accessible name of the X that closes the field ("Close filter"). */
  readonly closeLabel: string;
  /**
   * The field takes the focus, with the caret at the end, when it appears and whenever this number
   * changes (more text typed elsewhere was added to it).
   */
  readonly focusToken: number;
  /** The field got the focus, so the request of `focusToken` is served. */
  readonly onFocus: () => void;
  readonly onChange: (value: string) => void;
  /** Escape in the field, or its X. */
  readonly onClose: () => void;
  /** Enter in the field, never one that ends an input method's composition. */
  readonly onEnter: () => void;
  /** Up or Down in the field: a move in what it filters. */
  readonly onArrow: (direction: "up" | "down") => void;
}

/**
 * A one-line search field in a bar of its own (type to filter, owner decision 2026-12-21): an
 * icon, the editable text and an X. Escape and the X close it, Enter, Up and Down act on what it
 * filters; those keys go no further, so app-wide shortcuts (a key bound to Escape) do not run as well. Other keys
 * type, `*` included.
 */
export function SearchField(props: SearchFieldProps) {
  const input = useRef<HTMLInputElement | null>(null);
  const { focusToken } = props;
  useEffect(() => {
    const element = input.current;
    if (element === null || focusToken < 0) return;
    element.focus();
    element.setSelectionRange(element.value.length, element.value.length);
  }, [focusToken]);
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      props.onClose();
    } else if (event.key === "Enter") {
      event.preventDefault();
      props.onEnter();
    } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
      event.preventDefault();
      props.onArrow(event.key === "ArrowUp" ? "up" : "down");
    }
  };
  return (
    <div
      className={cn(
        EMBEDDED_HOST,
        "flex min-w-0 items-center gap-1 border-t border-border bg-statusbar-bg px-1",
      )}
    >
      <Icon name="filter" className="ml-1 size-(--fd-icon-size) shrink-0 text-muted-fg" />
      <Input
        ref={input}
        type="search"
        aria-label={props.label}
        value={props.value}
        enterKeyHint="search"
        autoComplete="off"
        spellCheck={false}
        className="flex-1 border-transparent bg-transparent [&::-webkit-search-cancel-button]:appearance-none"
        onFocus={props.onFocus}
        onChange={(event) => props.onChange(event.target.value)}
        onKeyDown={onKeyDown}
      />
      <EmbeddedButton icon="dismiss" label={props.closeLabel} onClick={props.onClose} />
    </div>
  );
}
