import { useEffect, useEffectEvent, useRef, useState } from "react";

export interface PathCrumb {
  readonly key: string;
  readonly label: string;
}

export interface PathBarProps {
  /** Accessible name of the breadcrumb navigation, e.g. "Left panel path". */
  readonly label: string;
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
        className="fd-path-bar"
        onSubmit={(event) => {
          event.preventDefault();
          setEditing(false);
          props.onDone();
          props.onSubmit(draft);
        }}
      >
        <input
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
  return (
    <div className="fd-path-bar">
      <nav aria-label={props.label}>
        <ol className="fd-crumbs">
          {props.crumbs.map((crumb, index) => (
            <li key={crumb.key}>
              <button
                type="button"
                tabIndex={-1}
                aria-current={index === props.crumbs.length - 1 ? "location" : undefined}
                onClick={() => props.onCrumb(index)}
              >
                <span className="fd-label">{crumb.label}</span>
              </button>
            </li>
          ))}
        </ol>
      </nav>
      <button
        type="button"
        tabIndex={-1}
        className="fd-path-edit"
        aria-label={props.editLabel}
        onClick={() => {
          setDraft(props.text);
          setEditing(true);
        }}
      >
        ✎
      </button>
    </div>
  );
}
