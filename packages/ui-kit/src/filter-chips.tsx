import { Button } from "./button.tsx";
import { cn } from "./cn.ts";

export interface FilterChip {
  readonly id: string;
  /** The visible text and the accessible name, a count included ("Hard links: 2"). */
  readonly text: string;
  /** `attention`: what it leads to should be looked at. */
  readonly tone?: "attention" | "plain";
}

export interface FilterChipsProps {
  /** The accessible name of the group ("Show"). */
  readonly label: string;
  readonly chips: readonly FilterChip[];
  /** The id of the chip in force. */
  readonly value: string;
  readonly onSelect: (id: string) => void;
}

/** What a list can be narrowed to, one at a time: buttons that wrap to as many lines as they need. */
export function FilterChips({ label, chips, value, onSelect }: FilterChipsProps) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: a `fieldset` groups fields of a form, these are buttons.
    <div role="group" aria-label={label} className="flex flex-wrap gap-(--fd-control-gap)">
      {chips.map(({ id, text, tone = "plain" }) => (
        <Button
          key={id}
          aria-pressed={id === value}
          className={cn(
            tone === "attention" && "border-job-partial-fg text-job-partial-fg",
            id === value && "bg-selected-bg font-semibold text-fg",
          )}
          onClick={() => onSelect(id)}
        >
          {text}
        </Button>
      ))}
    </div>
  );
}
