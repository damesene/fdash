import { Button } from "./button.tsx";
import { cn } from "./cn.ts";
import { FOCUS_RING_INSET } from "./focus-ring.ts";
import { Picture, type PictureShape, type PictureSource } from "./picture.tsx";

export interface CardItem {
  readonly id: string;
  readonly title: string;
  readonly subtitle?: string;
  readonly text?: string;
  /** Short ones beside each other. */
  readonly facts?: readonly string[];
  /** A mark: "In the file". */
  readonly badge?: string;
  readonly picture?: PictureSource;
  readonly selected: boolean;
}

export interface CardListProps {
  /** The accessible name. */
  readonly label: string;
  readonly items: readonly CardItem[];
  /** The room for pictures; without it a card has one only when it brings it. */
  readonly pictures?: PictureShape;
  readonly disabled?: boolean;
  /** The first nine show the digit that chooses them, where there is a keyboard; the app hears the keys. */
  readonly numbered?: boolean;
  readonly onSelect: (id: string) => void;
}

/** Things to choose one of, each with more to say than a label. Each card is one button. */
export function CardList(props: CardListProps) {
  const { label, items, pictures, disabled = false, numbered = false, onSelect } = props;
  return (
    <ul
      aria-label={label}
      className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(min(100%,var(--fd-card-min-width)),1fr))] gap-2 p-0"
    >
      {items.map((item, index) => (
        <li key={item.id} className="min-w-0">
          <Button
            aria-pressed={item.selected}
            {...(numbered && index < 9 ? { "aria-keyshortcuts": String(index + 1) } : {})}
            disabled={disabled}
            onClick={() => onSelect(item.id)}
            className={cn(
              "h-full min-h-hit w-full items-start justify-start gap-3 rounded-md px-3 py-2 text-left whitespace-normal",
              FOCUS_RING_INSET,
              item.selected && "border-accent bg-selected-bg hover:bg-selected-bg",
            )}
          >
            {pictures === undefined && item.picture === undefined ? null : (
              <Picture source={item.picture ?? null} label="" shape={pictures ?? "square"} size="card" />
            )}
            <CardText {...item} />
            {numbered && index < 9 ? (
              <span
                aria-hidden="true"
                className="shrink-0 rounded-sm border border-border px-1.5 font-sans text-meta text-muted-fg coarse:hidden"
              >
                {index + 1}
              </span>
            ) : null}
          </Button>
        </li>
      ))}
    </ul>
  );
}

function CardText({ title, subtitle, text, facts, badge }: CardItem) {
  return (
    <span className="grid min-w-0 flex-1 content-start gap-0.5">
      <span className="flex min-w-0 items-baseline gap-2">
        <span className="min-w-0 flex-1 font-semibold wrap-anywhere">{title}</span>
        {badge === undefined ? null : (
          <span className="shrink-0 rounded-sm bg-plugin-badge-bg px-1.5 text-meta text-plugin-badge-fg">
            {badge}
          </span>
        )}
      </span>
      {subtitle === undefined ? null : <span className="wrap-anywhere text-muted-fg">{subtitle}</span>}
      {facts === undefined ? null : (
        <span className="flex flex-wrap gap-x-3 text-meta text-muted-fg">
          {facts.map((fact) => (
            <span key={fact}>{fact}</span>
          ))}
        </span>
      )}
      {text === undefined ? null : (
        <span className="line-clamp-3 text-meta wrap-anywhere text-muted-fg">{text}</span>
      )}
    </span>
  );
}
