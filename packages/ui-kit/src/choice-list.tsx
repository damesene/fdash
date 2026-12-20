import { Button } from "./button.tsx";

export interface Choice {
  readonly key: string;
  readonly label: string;
  readonly onSelect: () => void;
}

export interface ChoiceListProps {
  readonly choices: readonly Choice[];
  /** The choices are still loading (`aria-busy`). */
  readonly busy?: boolean;
}

/**
 * A list of places or items to choose (roots, bookmarks, folders): full-width buttons whose long
 * names wrap, kept apart far enough for their touch hit areas.
 */
export function ChoiceList({ choices, busy }: ChoiceListProps) {
  return (
    <ul aria-busy={busy} className="m-0 grid list-none gap-1 p-0 coarse:gap-(--fd-control-gap) coarse:py-1">
      {choices.map((choice) => (
        <li key={choice.key}>
          <Button size="item" onClick={choice.onSelect}>
            {choice.label}
          </Button>
        </li>
      ))}
    </ul>
  );
}
