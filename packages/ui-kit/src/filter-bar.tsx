// biome-ignore-all lint/a11y/useSemanticElements: buttons that choose one of a few; a fieldset would add a legend, and native radios look different.
import * as RovingFocus from "@radix-ui/react-roving-focus";
import { Button } from "./button.tsx";
import { cn } from "./cn.ts";
import { type Tone, ToneIcon } from "./tone-icon.tsx";

export interface FilterChoice {
  readonly id: string;
  readonly label: string;
  /** How much there is of it, formatted. */
  readonly count?: string;
  readonly tone?: Tone;
}

export interface FilterBarProps {
  /** The accessible name of the group. */
  readonly label: string;
  readonly choices: readonly FilterChoice[];
  readonly chosen: string;
  readonly disabled?: boolean;
  readonly onSelect: (id: string) => void;
}

/** One of a few choices that all show, as buttons joined to each other; the arrow keys move between them. */
export function FilterBar({ label, choices, chosen, disabled = false, onSelect }: FilterBarProps) {
  return (
    <RovingFocus.Root asChild orientation="horizontal" loop>
      <div role="radiogroup" aria-label={label} className="flex max-w-full min-w-0 overflow-x-auto">
        {choices.map(({ id, label: text, count, tone }, at) => {
          const isChosen = id === chosen;
          return (
            <RovingFocus.Item key={id} asChild tabStopId={id} active={isChosen} focusable={!disabled}>
              <Button
                role="radio"
                aria-checked={isChosen}
                disabled={disabled}
                onClick={() => onSelect(id)}
                className={cn(
                  "min-h-control gap-1.5 rounded-none",
                  at > 0 && "-ml-px",
                  at === 0 && "rounded-l-sm",
                  at === choices.length - 1 && "rounded-r-sm",
                  isChosen && "relative border-accent bg-selected-bg hover:bg-selected-bg",
                )}
              >
                <ToneIcon tone={tone} />
                {text}
                {count === undefined ? null : (
                  <span className="text-meta text-muted-fg tabular-nums">{count}</span>
                )}
              </Button>
            </RovingFocus.Item>
          );
        })}
      </div>
    </RovingFocus.Root>
  );
}
