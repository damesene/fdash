import type { ScreenElementOf } from "@fdash-app/contracts";
import { cn, DetailsPane, Splitter } from "@fdash-app/ui-kit";
import { standBeside } from "@fdash-app/web-core";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { type Drawn, useDrawing } from "./drawing.ts";
import { ScreenButtons } from "./screen-buttons.tsx";
import { useDetailsSplit } from "./use-details-split.ts";

/** What the screen is about, with the details of what was chosen beside it, or over it in a narrow tab. */
export function ScreenSplit({
  element,
  column,
}: Drawn<ScreenElementOf<"split">> & { readonly column: (ids: readonly string[]) => ReactNode }) {
  const { t } = useTranslation();
  const { width, session } = useDrawing();
  const { id, main, details, empty, share } = element;
  const border = useDetailsSplit(share);
  const isBeside = standBeside(width);
  const covers = !isBeside && details?.open === true;
  const hasSide = isBeside && (details !== undefined || empty !== undefined);
  return (
    <div
      className={cn(
        "relative grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)] border-t border-border",
        hasSide ? "grid-cols-[minmax(0,var(--split))_auto_minmax(0,1fr)]" : "grid-cols-[minmax(0,1fr)]",
      )}
      style={{ "--split": `${border.value}%` }}
    >
      <div className="flex min-h-0 min-w-0 flex-col" inert={covers}>
        {column(main)}
      </div>
      {hasSide ? <Splitter label={t("screens.split")} {...border} /> : null}
      {details !== undefined && (hasSide || covers) ? (
        <div className={cn(hasSide && "min-h-0 min-w-0")}>
          <DetailsPane
            title={details.title}
            {...(details.actions === undefined ? {} : { actions: <ScreenButtons ids={details.actions} /> })}
            covers={
              covers
                ? { backLabel: t("screens.back"), onBack: () => session()?.act({ type: "dismiss", id }) }
                : undefined
            }
          >
            {column(details.children)}
          </DetailsPane>
        </div>
      ) : hasSide ? (
        <div className="grid place-content-center p-4 text-center text-muted-fg">{empty}</div>
      ) : null}
    </div>
  );
}
