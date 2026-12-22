import { DetailList } from "./detail-list.tsx";
import { MaskIcon } from "./mask-icon.tsx";

export interface InfoCardProps {
  /** The card's visible heading, which names its region. */
  readonly title: string;
  /** A plugin's SVG icon before the heading (a file type's), decorative, drawn by `MaskIcon`. */
  readonly iconSvg?: string;
  /** Terms and their values (`DetailList`). */
  readonly items: readonly (readonly [term: string, value: string])[];
}

/**
 * A read-only card of facts about one thing (a file type on the "File types" page): a region named
 * by its heading, an optional icon before it, and terms with their values in two columns that wrap
 * on a narrow screen. A list item, so cards go in a `list-none` list.
 */
export function InfoCard({ title, iconSvg, items }: InfoCardProps) {
  return (
    <li className="min-w-0">
      <section aria-label={title} className="grid gap-1 border-b border-border py-2">
        <div className="flex min-w-0 items-center gap-2">
          {iconSvg === undefined ? null : (
            <span aria-hidden="true" className="size-(--fd-icon-size) shrink-0 text-muted-fg">
              <MaskIcon svg={iconSvg} />
            </span>
          )}
          <h3 className="m-0 min-w-0 truncate text-base font-semibold">{title}</h3>
        </div>
        <DetailList items={items} />
      </section>
    </li>
  );
}
