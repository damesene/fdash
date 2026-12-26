export interface Fact {
  /** The place in the list. */
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly info?: string;
  /** The value before a change. */
  readonly was?: string;
}

/** Names with their values in two columns, with what a value was before and a line that explains it. */
export function FactList({
  items,
  was,
}: {
  readonly items: readonly Fact[];
  readonly was: (text: string) => string;
}) {
  return (
    // As in `DetailList`, a long name wraps and never squeezes its value.
    <dl className="m-0 grid grid-cols-[fit-content(40%)_minmax(0,1fr)] gap-x-4 gap-y-1">
      {items.map((item) => [
        <dt key={`${item.id}-t`} className="wrap-anywhere text-muted-fg">
          {item.label}
        </dt>,
        <dd key={`${item.id}-d`} className="m-0 min-w-0 whitespace-pre-line wrap-anywhere select-text">
          {item.was === undefined ? null : (
            <>
              <span className="sr-only">{was(item.was)}</span>
              <s aria-hidden="true" className="mr-2 text-muted-fg">
                {item.was}
              </s>
            </>
          )}
          {item.value}
          {item.info === undefined ? null : (
            <span className="block text-meta text-muted-fg">{item.info}</span>
          )}
        </dd>,
      ])}
    </dl>
  );
}
