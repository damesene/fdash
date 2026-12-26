import { Button } from "./button.tsx";

/** What the other set of values has: "Everywhere: Compact", or "Phone: Comfortable" as the way there. */
export interface SettingNoteText {
  readonly text: string;
  /** What a screen reader says in its place, when the short text needs its surroundings. */
  readonly spoken?: string | undefined;
  /** Leads to the other values. */
  readonly onSelect?: (() => void) | undefined;
}

/** The note of a setting or of a whole page of them. */
export function SettingNote({ text, spoken, onSelect }: SettingNoteText) {
  if (onSelect !== undefined) {
    return (
      <Button
        variant="ghost"
        className="h-auto max-w-full border-0 p-0 text-left text-sm leading-normal whitespace-normal wrap-anywhere text-link-fg hover:bg-transparent hover:underline"
        onClick={onSelect}
      >
        {text}
      </Button>
    );
  }
  if (spoken === undefined) return <span className="text-sm text-fg">{text}</span>;
  return (
    <>
      <span aria-hidden="true" className="text-sm text-fg">
        {text}
      </span>
      <span className="sr-only">{spoken}</span>
    </>
  );
}
