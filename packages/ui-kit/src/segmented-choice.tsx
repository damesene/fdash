import { useId } from "react";
import { cn } from "./cn.ts";

export interface SegmentedOption {
  readonly id: string;
  readonly label: string;
}

export interface SegmentedChoiceProps {
  /** The accessible name of the group ("Values for"). */
  readonly label: string;
  readonly options: readonly SegmentedOption[];
  /** The id of the chosen option. */
  readonly value: string;
  readonly onSelect: (id: string) => void;
  /** Takes the whole width, its options equally wide. */
  readonly fill?: boolean;
}

/**
 * One of a few options, all of them in sight, side by side: a group of radio buttons, so Tab goes to the chosen one
 * and the arrow keys choose. The chosen one is filled and bold.
 */
export function SegmentedChoice({ label, options, value, onSelect, fill = false }: SegmentedChoiceProps) {
  const name = useId();
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cn(
        "shrink-0 rounded-md border border-control-border",
        fill ? "flex w-full" : "inline-flex",
        "divide-x divide-control-border has-focus-visible:ring-2 has-focus-visible:ring-focus-ring",
      )}
    >
      {options.map((option) => (
        // The radio button lies over its whole segment, invisible, so it takes the press itself.
        <label
          key={option.id}
          className={cn(
            "relative flex min-h-control items-center justify-center px-3 whitespace-nowrap",
            "text-muted-fg first:rounded-l-md last:rounded-r-md hover:bg-hover-bg",
            "has-checked:bg-selected-bg has-checked:font-semibold has-checked:text-fg",
            fill && "flex-1",
          )}
        >
          <input
            type="radio"
            name={name}
            value={option.id}
            checked={option.id === value}
            onChange={() => onSelect(option.id)}
            className="absolute inset-0 m-0 size-full cursor-default opacity-0"
          />
          {option.label}
        </label>
      ))}
    </div>
  );
}
