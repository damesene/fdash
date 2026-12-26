// biome-ignore-all lint/a11y/useSemanticElements: a grid that draws only the rows in view cannot be a `<table>`: its rows are positioned.
// biome-ignore-all lint/a11y/useFocusableInteractive: the grid holds the focus and hears the keys; its rows and cells are named by `aria-activedescendant`.
// biome-ignore-all lint/a11y/useKeyWithClickEvents: as above.
import type { MouseEvent, ReactNode } from "react";
import { Button } from "./button.tsx";
import { cn } from "./cn.ts";
import { cursorState, type RowCursor } from "./cursor-state.ts";
import { Icon } from "./icons.tsx";
import { Picture } from "./picture.tsx";
import { belowOf, RecordBelow, RecordValue } from "./record-cell.tsx";
import type { RecordCell, RecordColumn, RecordParts, RecordRow, RecordStrings } from "./record-types.ts";
import { ToneIcon } from "./tone-icon.tsx";

export interface RecordRowProps {
  readonly id: string;
  readonly row: RecordRow;
  readonly index: number;
  readonly top: number;
  readonly columns: readonly RecordColumn[];
  /** The place of the column under which the second line begins. */
  readonly belowFrom: number;
  readonly parts: RecordParts;
  readonly isTree: boolean;
  readonly cursor: RowCursor;
  /** The column of the cursor, where it moves from cell to cell. */
  readonly cursorColumn: string | undefined;
  readonly strings: RecordStrings;
  /** The field over a cell that is edited, with its column. */
  readonly editor: { readonly column: string; readonly field: ReactNode } | undefined;
  readonly onPress: (event: MouseEvent, column: string | undefined) => void;
  readonly onOpen: (column: string | undefined) => void;
  readonly onTick: (range: boolean) => void;
  readonly onFold: () => void;
  readonly onMenu: (anchor: HTMLElement) => void;
}

const EMPTY: RecordCell = { text: "" };

/** One row of a `RecordTable`: a heading over the whole width, or its cells in the columns of the table. */
export function RecordTableRow(props: RecordRowProps) {
  const { id, row, index, top, columns, parts, isTree, cursor, cursorColumn } = props;
  // With one column in view the cursor is the row's, though its keys act on the cell.
  const isCell =
    cursorColumn !== undefined &&
    !row.heading &&
    columns.some(({ away }, at) => at > 0 && away === undefined);
  const isSelected = !parts.ticks && row.ticked === true;
  const below = !row.heading ? belowOf(columns, row.cells) : [];
  const shown = columns.filter(({ away }) => away === undefined);
  // The field over a cell is as high as the row, so the second line would shine through it.
  const isUnderField = shown.findIndex((column) => column.id === props.editor?.column) >= props.belowFrom;
  return (
    <div
      id={id}
      role="row"
      // The header is the first row.
      aria-rowindex={index + 2}
      aria-selected={row.ticked === undefined ? undefined : row.ticked === true}
      {...(isTree ? { "aria-level": (row.level ?? 0) + 1 } : {})}
      {...(row.collapsed === undefined ? {} : { "aria-expanded": !row.collapsed })}
      data-cursor={cursor === "none" ? undefined : cursor}
      className={cn(
        "group/row absolute inset-x-0 top-(--row-top) grid h-(--row-height) cursor-default grid-cols-(--record-columns) items-center pr-2 pl-1 select-none",
        row.heading ? "bg-columns-bg font-semibold" : "hover:bg-hover-bg",
        isSelected && "bg-selected-bg hover:bg-selected-bg",
        isCell ? !isSelected && cursor !== "none" && "bg-hover-bg" : cursorState(cursor),
        isSelected && !isCell && "fine:bg-selected-bg group-data-keyed/list:bg-selected-bg",
      )}
      style={{ "--row-top": `${top}px` }}
      onClick={(event) => props.onPress(event, columnAt(event))}
      onDoubleClick={(event) => props.onOpen(columnAt(event))}
    >
      {parts.ticks ? <Tick {...props} /> : null}
      {row.heading ? (
        <Heading {...props} />
      ) : (
        <>
          {columns.map((column, at) => (
            <Cell
              key={column.id}
              {...props}
              column={column}
              at={at}
              hasBelow={below.length > 0}
              isAtCursor={isCell && column.id === cursorColumn}
            />
          ))}
          {below.length === 0 || isUnderField ? null : <Below {...props} cells={below} />}
        </>
      )}
      {parts.actions ? <MenuButton {...props} /> : null}
    </div>
  );
}

const columnAt = (event: MouseEvent): string | undefined =>
  event.target instanceof Element
    ? (event.target.closest("[data-column]")?.getAttribute("data-column") ?? undefined)
    : undefined;

function Tick({ row, strings, onTick }: RecordRowProps) {
  return (
    <span role="gridcell" className="flex h-full items-center pl-1">
      {row.ticked === undefined ? null : (
        <input
          type="checkbox"
          tabIndex={-1}
          aria-label={strings.tick}
          checked={row.ticked === true}
          ref={(box) => {
            if (box !== null) box.indeterminate = row.ticked === "some";
          }}
          onChange={() => undefined}
          onClick={(event) => {
            event.stopPropagation();
            onTick(event.shiftKey);
          }}
          onDoubleClick={(event) => event.stopPropagation()}
          className="size-4 accent-accent coarse:size-5"
        />
      )}
    </span>
  );
}

/** The arrow of a row that folds, in the room of one level. */
function Fold({ row, strings, onFold }: Pick<RecordRowProps, "row" | "strings" | "onFold">) {
  if (row.collapsed === undefined) return null;
  return (
    <Button
      variant="ghost"
      tabIndex={-1}
      aria-label={row.collapsed ? strings.expand : strings.collapse}
      className="h-full min-h-0 w-row-icon min-w-0 border-0 px-0 text-muted-fg hover:text-fg"
      onClick={(event) => {
        event.stopPropagation();
        onFold();
      }}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      <Icon name={row.collapsed ? "submenu" : "expand"} className="size-(--fd-icon-size)" />
    </Button>
  );
}

function Heading({ row, strings, columns, onFold }: RecordRowProps) {
  const cell = row.cells[0] ?? EMPTY;
  return (
    <span
      role="gridcell"
      aria-colspan={columns.length}
      className="col-span-(--record-count) flex h-full min-w-0 items-center gap-2 pl-1"
    >
      <Fold row={row} strings={strings} onFold={onFold} />
      <RecordValue cell={cell} was={strings.was} />
      {cell.info === undefined ? null : (
        <span className="shrink-0 pr-2 text-meta font-normal text-muted-fg">{cell.info}</span>
      )}
    </span>
  );
}

const ASPECT = { portrait: 2 / 3, square: 1, landscape: 16 / 9 } as const;

/** The columns without a place: over all columns from the first one with texts, under the line of the values. */
function Below({
  row,
  parts,
  strings,
  belowFrom,
  cells,
}: RecordRowProps & { readonly cells: ReturnType<typeof belowOf> }) {
  const level = row.level ?? 0;
  const folds = row.collapsed === undefined ? 0 : 1;
  const hasPicture = row.picture !== undefined || parts.pictures !== undefined;
  const gaps = (level > 0 ? 1 : 0) + folds + (hasPicture ? 1 : 0);
  return (
    <span
      role="gridcell"
      className="pointer-events-none absolute inset-0 col-start-(--below-start) col-end-(--below-end) grid min-w-0 content-center pr-2 pl-[calc(var(--fd-space)+var(--lead-icons)*var(--fd-row-icon-size)+var(--lead-picture)*var(--fd-picture-row)+var(--lead-gaps)*var(--fd-space)*1.5)] leading-tight"
      style={{
        "--below-start": belowFrom + (parts.ticks ? 2 : 1),
        "--below-end": parts.actions ? -2 : -1,
        "--lead-icons": belowFrom > 0 ? 0 : level + folds,
        "--lead-picture": belowFrom > 0 || !hasPicture ? 0 : ASPECT[parts.pictures ?? "square"],
        "--lead-gaps": belowFrom > 0 ? 0 : gaps,
      }}
    >
      <span aria-hidden="true">{"\u00a0"}</span>
      <RecordBelow cells={cells} was={strings.was} />
    </span>
  );
}

interface CellProps extends RecordRowProps {
  readonly column: RecordColumn;
  readonly at: number;
  /** The row has a second line of its own, so the values stand in the first. */
  readonly hasBelow: boolean;
  readonly isAtCursor: boolean;
}

function Cell(props: CellProps) {
  const { row, column, at, hasBelow, isAtCursor, parts, strings, editor, id, cursor } = props;
  const isFirst = at === 0;
  const cell = row.cells[props.columns.indexOf(column)] ?? EMPTY;
  if (column.away !== undefined) return null;
  const isEdited = editor?.column === column.id;
  return (
    <span
      id={`${id}-${at}`}
      role="gridcell"
      data-column={column.id}
      className={cn(
        "flex h-full min-w-0 items-center gap-1.5 pr-2 pl-1",
        isAtCursor && !isEdited && cursorState(cursor),
      )}
    >
      {isFirst ? (
        <>
          {row.level === undefined || row.level === 0 ? null : (
            <span
              className="w-[calc(var(--level)*var(--fd-row-icon-size))] shrink-0"
              style={{ "--level": row.level }}
            />
          )}
          <Fold {...props} />
          {row.picture === undefined && parts.pictures === undefined ? null : (
            <Picture source={row.picture ?? null} label="" shape={parts.pictures ?? "square"} size="row" />
          )}
        </>
      ) : null}
      {isEdited ? (
        editor.field
      ) : (
        <span
          className={cn("grid min-w-0 flex-1 leading-tight", column.numeric === true && "justify-items-end")}
        >
          <RecordValue
            cell={cell}
            path={column.path === true}
            numeric={column.numeric === true}
            was={strings.was}
          />
          {hasBelow ? (
            <span aria-hidden="true" className="text-meta">
              {"\u00a0"}
            </span>
          ) : cell.info === undefined ? null : (
            <span className="truncate text-meta text-muted-fg">{cell.info}</span>
          )}
        </span>
      )}
    </span>
  );
}

function MenuButton({ row, strings, onMenu }: RecordRowProps) {
  return (
    <span role="gridcell" className="flex h-full items-center justify-end">
      {row.problem === undefined ? null : <ToneIcon tone="error" label={row.problem} />}
      {row.hasActions ? (
        <Button
          variant="ghost"
          tabIndex={-1}
          aria-label={strings.actions}
          title={row.problem ?? strings.actions}
          className="size-(--fd-row-height) min-w-0 border-0 px-0 text-muted-fg hover:text-fg fine:opacity-0 fine:group-hover/row:opacity-100 fine:group-data-cursor/row:opacity-100"
          onClick={(event) => {
            event.stopPropagation();
            onMenu(event.currentTarget);
          }}
          onDoubleClick={(event) => event.stopPropagation()}
        >
          <Icon name="more" className="size-(--fd-icon-size)" />
        </Button>
      ) : null}
    </span>
  );
}
