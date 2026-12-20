export interface ClipboardBarDraft {
  readonly id: string;
  /** What the draft holds, e.g. "Copy: a.txt, b.txt"; also the accessible name of its group. */
  readonly title: string;
  readonly canPaste: boolean;
}

export interface ClipboardBarProps {
  /** Accessible name of the bar ("Clipboard"). */
  readonly label: string;
  readonly drafts: readonly ClipboardBarDraft[];
  readonly pasteLabel: string;
  readonly clearLabel: string;
  readonly onPaste: (draftId: string) => void;
  readonly onClear: (draftId: string) => void;
}

/**
 * The pending clipboard drafts (brief 11.5), each with Paste and Clear. Hidden while there is
 * none. Each draft is a group named after what it holds, so its buttons read "Paste" and "Clear"
 * in that context.
 */
export function ClipboardBar(props: ClipboardBarProps) {
  if (props.drafts.length === 0) return null;
  return (
    <section className="fd-clipboard-bar" aria-label={props.label}>
      {props.drafts.map((draft) => (
        <fieldset key={draft.id} className="fd-clipboard-draft">
          <legend className="fd-clipboard-title">{draft.title}</legend>
          <button type="button" disabled={!draft.canPaste} onClick={() => props.onPaste(draft.id)}>
            {props.pasteLabel}
          </button>
          <button type="button" onClick={() => props.onClear(draft.id)}>
            {props.clearLabel}
          </button>
        </fieldset>
      ))}
    </section>
  );
}
