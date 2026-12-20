export interface DetailListProps {
  /** Terms and their values, in order; terms are unique. */
  readonly items: readonly (readonly [term: string, value: string])[];
}

/** Terms and their values in two aligned columns (properties, the two sides of a conflict). */
export function DetailList({ items }: DetailListProps) {
  return (
    <dl className="m-0 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1">
      {items.map(([term, value]) => [
        <dt key={`${term}-t`} className="text-muted-fg">
          {term}
        </dt>,
        <dd key={`${term}-d`} className="m-0 wrap-anywhere">
          {value}
        </dd>,
      ])}
    </dl>
  );
}
