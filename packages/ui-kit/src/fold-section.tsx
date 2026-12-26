import { type ReactNode, useId } from "react";
import { Button } from "./button.tsx";
import { Icon } from "./icons.tsx";

export interface FoldSectionProps {
  /** The visible heading and accessible name. */
  readonly title: string;
  /** `undefined`: it cannot be folded. */
  readonly folded: boolean | undefined;
  readonly onFold: (folded: boolean) => void;
  /** Buttons at the title. */
  readonly actions?: ReactNode;
  readonly children: ReactNode;
}

/** Parts that belong together under a heading; one that folds has its heading as the button. */
export function FoldSection({ title, folded, onFold, actions, children }: FoldSectionProps) {
  const id = useId();
  const isFolded = folded === true;
  return (
    <section aria-labelledby={id} className="grid min-w-0 gap-2">
      <div className="flex min-h-control min-w-0 flex-wrap items-center gap-2 border-b border-border">
        <h3 id={id} className="m-0 min-w-0 flex-1 text-base font-semibold wrap-anywhere">
          {folded === undefined ? (
            title
          ) : (
            <Button
              variant="ghost"
              aria-expanded={!isFolded}
              onClick={() => onFold(!isFolded)}
              className="-ml-2 max-w-full justify-start text-left whitespace-normal"
            >
              <Icon name={isFolded ? "submenu" : "expand"} className="size-(--fd-icon-size) shrink-0" />
              {title}
            </Button>
          )}
        </h3>
        {actions}
      </div>
      {isFolded ? null : children}
    </section>
  );
}
