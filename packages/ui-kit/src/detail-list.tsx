import type { ReactNode } from "react";

export interface DetailListProps {
  /** Terms and their values, in order; terms are unique. */
  readonly items: readonly (readonly [term: string, value: ReactNode])[];
}

/** Terms and their values in two aligned columns (properties, the two sides of a conflict). */
export function DetailList({ items }: DetailListProps) {
  return (
    // A term takes at most 40 % of the width and wraps beyond it, so a long term never squeezes
    // its value into a column one letter wide (owner 2026-12-21, the conflict dialog on a phone).
    <dl className="m-0 grid grid-cols-[fit-content(40%)_minmax(0,1fr)] gap-x-4 gap-y-1">
      {items.map(([term, value]) => [
        <dt key={`${term}-t`} className="wrap-anywhere text-muted-fg">
          {term}
        </dt>,
        <dd key={`${term}-d`} className="m-0 wrap-anywhere">
          {value}
        </dd>,
      ])}
    </dl>
  );
}
