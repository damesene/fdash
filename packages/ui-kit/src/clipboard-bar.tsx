import { Button } from "./button.tsx";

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
    <section
      aria-label={props.label}
      className="flex flex-wrap gap-2 border-b border-border bg-accent-subtle px-3 py-1 coarse:py-[0.3rem]"
    >
      {props.drafts.map((draft) => (
        <fieldset
          key={draft.id}
          className="m-0 flex min-w-0 items-center gap-(--fd-control-gap) border-0 p-0"
        >
          <legend className="float-left mr-1 max-w-[min(24rem,60vw)] truncate p-0">{draft.title}</legend>
          <Button disabled={!draft.canPaste} onClick={() => props.onPaste(draft.id)}>
            {props.pasteLabel}
          </Button>
          <Button onClick={() => props.onClear(draft.id)}>{props.clearLabel}</Button>
        </fieldset>
      ))}
    </section>
  );
}
