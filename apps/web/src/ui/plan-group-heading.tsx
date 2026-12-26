import { formatPathText } from "@fdash-app/contracts";
import { Tag } from "@fdash-app/ui-kit";
import type { PlanGroup } from "@fdash-app/web-core";
import { useTranslation } from "react-i18next";
import { changeText } from "./plan-texts.ts";

export interface PlanGroupHeadingProps {
  readonly id: string;
  readonly group: PlanGroup;
}

/** The folder of the edited files below it, and once what they have in common. */
export function PlanGroupHeading({ id, group }: PlanGroupHeadingProps) {
  const { t } = useTranslation();
  const { folder, count, common, notices } = group;
  return (
    <div id={id} className="grid gap-0.5 border-b border-border pt-3 pb-1 wrap-anywhere">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <h3 className="m-0 text-[length:inherit] font-semibold">{formatPathText(folder)}</h3>
        <span className="text-sm text-muted-fg">{t("plugins.group.files", { count })}</span>
        {notices.map((notice) => (
          <Tag key={notice} text={t(`plugins.notice.${notice}`)} tone="neutral" />
        ))}
      </div>
      {common.map((said) => (
        <p key={said.count} className="m-0 text-sm">
          {t(said.count === count ? "plugins.group.all" : "plugins.group.most", {
            changes: said.changes.map((change) => changeText(t, change)).join(" · "),
            files: said.count,
            total: count,
          })}
        </p>
      ))}
    </div>
  );
}
