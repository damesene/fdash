import { cn } from "./cn.ts";
import type { RecordCell, RecordColumn } from "./record-types.ts";
import { ToneIcon, toneText } from "./tone-icon.tsx";

/** A value in one line, with its sign, what it was before and what is wrong with it. */
export function RecordValue({
  cell,
  path = false,
  numeric = false,
  was,
}: {
  readonly cell: RecordCell;
  readonly path?: boolean;
  readonly numeric?: boolean;
  readonly was: (text: string) => string;
}) {
  const { error, text } = cell;
  const tone = error === undefined ? cell.tone : "error";
  return (
    <span
      title={error ?? text}
      className={cn("flex min-w-0 items-center gap-1", numeric && "justify-end tabular-nums", toneText(tone))}
    >
      <ToneIcon tone={tone} {...(error === undefined ? {} : { label: error })} />
      {cell.was === undefined ? null : (
        <>
          <span className="sr-only">{was(cell.was)}</span>
          <s aria-hidden="true" className="min-w-0 shrink truncate text-muted-fg">
            {cell.was}
          </s>
        </>
      )}
      {path ? <PathText text={text} /> : <span className="min-w-0 truncate">{text}</span>}
    </span>
  );
}

function PathText({ text }: { readonly text: string }) {
  const at = text.lastIndexOf("/");
  if (at <= 0) return <span className="min-w-0 truncate">{text}</span>;
  return (
    <span className="flex min-w-0">
      <span className="min-w-0 shrink-9999 truncate">{text.slice(0, at)}</span>
      <span className="min-w-0 truncate">{text.slice(at)}</span>
    </span>
  );
}

type NamedCell = readonly [Pick<RecordColumn, "id" | "title" | "path" | "numeric">, RecordCell];

/** What stands on the second line where a column is below: the second lines of the columns that stay, then those without a place. */
export function belowOf(
  columns: readonly RecordColumn[],
  cells: readonly RecordCell[],
): readonly NamedCell[] {
  if (!columns.some(({ away }) => away === "below")) return [];
  const named = columns.map((column, at): readonly [RecordColumn, RecordCell] => [
    column,
    cells[at] ?? { text: "" },
  ]);
  const infos = named.flatMap(([{ id, title, away }, { info }]): readonly NamedCell[] =>
    info === undefined || away !== undefined ? [] : [[{ id: `${id} info`, title }, { text: info }]],
  );
  const below = named.filter(
    ([{ away }, { text, was }]) => away === "below" && (text !== "" || was !== undefined),
  );
  return [...infos, ...below];
}

/** The second line of a row. A number or a path alone says little, so its column is named. */
export function RecordBelow({
  cells,
  was,
}: {
  readonly cells: readonly NamedCell[];
  readonly was: (text: string) => string;
}) {
  return (
    <span className="flex min-w-0 items-center gap-1 text-meta text-muted-fg">
      {cells.map(([{ id, title, path, numeric }, cell], index) => (
        <span key={id} className="flex min-w-0 items-center gap-1">
          {index === 0 ? null : <span aria-hidden="true">·</span>}
          {numeric === true || path === true ? <span className="shrink-0">{title}</span> : null}
          <RecordValue cell={cell} path={path === true} was={was} />
        </span>
      ))}
    </span>
  );
}
