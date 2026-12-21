import { Glyph, type IconSource } from "./glyph.tsx";
import { IconButton } from "./icon-button.tsx";
import { Icon } from "./icons.tsx";

interface AddListItem {
  readonly id: string;
  /** The item's name (a command's title); also the row's accessible name. */
  readonly label: string;
  readonly icon: IconSource;
}

export interface AddListProps {
  /** Accessible name of the list, also shown above it ("Plugin commands"). */
  readonly label: string;
  readonly items: readonly AddListItem[];
  /** Accessible name of an item's Add button, e.g. "Add Unpack here". */
  readonly addLabel: (item: string) => string;
  readonly onAdd: (id: string) => void;
}

/**
 * Items the user may add to a list (owner 2026-12-21, plugin commands under an action bar list on
 * its settings page): each row has its icon, its name and an Add button. Draws nothing when there
 * is nothing to add. Props in, `onAdd` out.
 */
export function AddList({ label, items, addLabel, onAdd }: AddListProps) {
  if (items.length === 0) return null;
  return (
    <div className="grid gap-1">
      <span aria-hidden="true" className="text-meta text-muted-fg">
        {label}
      </span>
      <ul aria-label={label} className="m-0 grid list-none gap-1 p-0">
        {items.map((item) => (
          <li
            key={item.id}
            aria-label={item.label}
            className="flex min-h-control items-center gap-(--fd-control-gap) rounded-sm border border-dashed border-border px-1"
          >
            <Glyph source={item.icon} className="size-(--fd-icon-size) shrink-0" />
            <span className="min-w-0 flex-1 truncate">{item.label}</span>
            <IconButton label={addLabel(item.label)} variant="ghost" onClick={() => onAdd(item.id)}>
              <Icon name="add" />
            </IconButton>
          </li>
        ))}
      </ul>
    </div>
  );
}
