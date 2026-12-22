import { PullIndicator } from "@fdash-app/ui-kit";
import type { TFunction } from "i18next";
import { useEffect } from "react";
import type { PullFeed } from "./pull-feed.ts";
import { usePullToRefresh } from "./use-pull-to-refresh.ts";

export interface PullOverlayProps {
  readonly feed: PullFeed;
  /** Whether the shown list is being read (the refresh runs until it ends). */
  readonly fetching: boolean;
  readonly refresh: () => void;
  readonly t: TFunction;
}

/** The spinner over the shown list: it follows the pull and spins while the refresh runs. */
export function PullOverlay({ feed, fetching, refresh, t }: PullOverlayProps) {
  const pull = usePullToRefresh(fetching, refresh);
  const { onPull, onRefresh } = pull;
  useEffect(() => feed.listen({ onPull, onRefresh }), [feed, onPull, onRefresh]);
  const { phase } = pull.indicator;
  return (
    <PullIndicator
      {...pull.indicator}
      label={t("pullToRefresh.status")}
      text={
        phase === "refreshing"
          ? t("pullToRefresh.refreshing")
          : phase === "armed"
            ? t("pullToRefresh.release")
            : t("pullToRefresh.pull")
      }
    />
  );
}
