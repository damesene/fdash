import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Button } from "./button.tsx";
import { cn } from "./cn.ts";
import { Input } from "./form.tsx";
import { IconButton } from "./icon-button.tsx";
import { Icon } from "./icons.tsx";

export interface PathCrumb {
  readonly key: string;
  readonly label: string;
}

export interface PathBarProps {
  /** Accessible name of the breadcrumb navigation, e.g. "Left panel path". */
  readonly label: string;
  /** The first crumb is the top of the hierarchy (the roots overview, `/`): a home icon named by its label. */
  readonly crumbs: readonly PathCrumb[];
  /** The text form shown when editing. */
  readonly text: string;
  readonly editLabel: string;
  readonly inputLabel: string;
  readonly onCrumb: (index: number) => void;
  /** A path typed by the user; the app parses and opens it. */
  readonly onSubmit: (text: string) => void;
  /** Changes whenever the app asks for the text field (the "edit path" command). */
  readonly editToken: number;
  /** Editing ended with Enter or Escape; the app returns focus to the list. */
  readonly onDone: () => void;
  /** An overflow (⋮) button at the end that opens the path's menu, named `menu.label`. */
  readonly menu?: { readonly label: string; readonly onOpen: (anchor: HTMLElement) => void };
  /**
   * The bar belongs to the active one of several panels shown side by side: it is tinted with the
   * accent (Total Commander style), which tells which panel the keyboard steers.
   */
  readonly active?: boolean;
}

const BAR =
  "flex min-w-0 items-center gap-1 border-b border-border px-2 py-[0.2rem] coarse:h-strip coarse:gap-(--fd-control-gap) coarse:py-0";

function barClass(active: boolean | undefined): string {
  return cn(BAR, active === true ? "bg-pathbar-active-bg" : "bg-pathbar-bg");
}

/**
 * Breadcrumbs of the folder a tab shows, plus an editable text field (brief 11.6). Enter opens the
 * typed path, Escape returns to the breadcrumbs.
 */
export function PathBar(props: PathBarProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(props.text);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (editing) input.current?.select();
  }, [editing]);

  // Only a new token opens the field: not mounting (the bar remounts per tab) and not the text
  // changing on navigation.
  const seenToken = useRef(props.editToken);
  const { editToken } = props;
  const openWithText = useEffectEvent(() => {
    setDraft(props.text);
    setEditing(true);
  });
  useEffect(() => {
    if (seenToken.current === editToken) return;
    seenToken.current = editToken;
    openWithText();
  }, [editToken]);

  if (editing) {
    return (
      <form
        className={barClass(props.active)}
        onSubmit={(event) => {
          event.preventDefault();
          setEditing(false);
          props.onDone();
          props.onSubmit(draft);
        }}
      >
        <Input
          ref={input}
          aria-label={props.inputLabel}
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            // Escape belongs to the field here: it must not also clear the selection.
            if (event.key !== "Escape") return;
            event.preventDefault();
            setEditing(false);
            props.onDone();
          }}
          onBlur={() => setEditing(false)}
        />
      </form>
    );
  }
  const last = props.crumbs.length - 1;
  return (
    <div className={barClass(props.active)}>
      <nav aria-label={props.label} className="flex min-w-0 flex-1 self-stretch overflow-hidden">
        {/* The path starts at the left while it fits; when it is too long, its start is cut off and
            the deepest folders stay visible (crumbs keep their width, the list overflows at its start). */}
        {/* On touch the list keeps room inside its clipping box for the crumbs' 44 px hit areas. */}
        <ol className="m-0 flex h-full min-w-0 shrink list-none justify-end overflow-hidden p-0 whitespace-nowrap coarse:gap-0 coarse:px-1">
          {props.crumbs.map((crumb, index) => (
            <li key={crumb.key} className="flex max-w-full flex-none items-center">
              {index > 0 ? (
                <span aria-hidden="true" className="px-[0.15rem] text-muted-fg">
                  ›
                </span>
              ) : null}
              {index === 0 ? (
                <IconButton
                  label={crumb.label}
                  variant="ghost"
                  tabIndex={-1}
                  aria-current={index === last ? "location" : undefined}
                  onClick={() => props.onCrumb(index)}
                >
                  <Icon name="home" />
                </IconButton>
              ) : (
                <Button
                  variant="ghost"
                  tabIndex={-1}
                  aria-current={index === last ? "location" : undefined}
                  onClick={() => props.onCrumb(index)}
                  className={cn("max-w-56 min-w-0 border-0 px-1", index === last && "font-semibold")}
                >
                  <span className="block min-w-0 truncate">{crumb.label}</span>
                </Button>
              )}
            </li>
          ))}
        </ol>
      </nav>
      <IconButton
        label={props.editLabel}
        variant="ghost"
        tabIndex={-1}
        onClick={() => {
          setDraft(props.text);
          setEditing(true);
        }}
      >
        <Icon name="edit" />
      </IconButton>
      {props.menu === undefined ? null : (
        <IconButton
          label={props.menu.label}
          variant="ghost"
          tabIndex={-1}
          aria-haspopup="dialog"
          onClick={(event) => props.menu?.onOpen(event.currentTarget)}
        >
          <Icon name="more" />
        </IconButton>
      )}
    </div>
  );
}
