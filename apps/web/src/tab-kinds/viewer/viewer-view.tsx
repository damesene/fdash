import { focusIsFree, Icon, IconButton, StatusMessage, ViewerFrame } from "@fdash-app/ui-kit";
import { type TabState, viewedName, viewerData } from "@fdash-app/web-core";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useFrameDesk, useFrameStatus } from "../../features/frames/frame-desk-context.ts";
import { FrameSlot } from "../../features/frames/frame-slot.tsx";
import { useViewersView } from "../../features/viewers/viewers-context.ts";

export interface ViewerViewProps {
  readonly tab: TabState;
  readonly form: "panel" | "window";
  /** Its panel is the active one. */
  readonly active: boolean;
  /** Changes whenever the page should take the focus; 0: not yet. */
  readonly focusToken: number;
  /** The focus came to it. */
  readonly onFocus?: () => void;
}

/** The commands with a button in the header; those that cannot run are left out. */
const TOOLS = [
  { id: "viewer.switch", icon: "openWith", label: "commands.viewer.switch" },
  { id: "viewer.fullWindow", icon: "fullWindow", label: "commands.viewer.fullWindow" },
  { id: "viewer.inPanel", icon: "leaveFullWindow", label: "commands.viewer.inPanel" },
  { id: "viewer.attach", icon: "attachTab", label: "commands.viewer.attach" },
] as const;

/**
 * A viewer's tab: the header and the place of its page, which the frame layer draws there. A viewer
 * whose plugin is gone says so and can still be closed, or opened with another viewer.
 */
export function ViewerView({ tab, form, active, focusToken, onFocus }: ViewerViewProps) {
  const { t } = useTranslation();
  const desk = useFrameDesk();
  const { loaded, viewerOf, run, isEnabled } = useViewersView();
  const { failed, retry } = useFrameStatus(tab.id);
  // Where focus goes when the page hands it back (Tab past its last control): the Close button.
  const closeButton = useRef<HTMLButtonElement>(null);
  const [leftPage, setLeftPage] = useState(false);
  const focusClose = useCallback(() => {
    setLeftPage(true);
    closeButton.current?.focus();
  }, []);
  const data = viewerData(tab);
  const missing = loaded && data !== undefined && viewerOf(data.viewerId) === undefined;

  const lastToken = useRef<number | null>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new token asks for the focus; `active` only counts then.
  useEffect(() => {
    const close = closeButton.current;
    if (close === null) return;
    const asked = lastToken.current !== null && lastToken.current !== focusToken;
    lastToken.current = focusToken;
    if (focusToken === 0) return;
    if (!asked && !(active && focusIsFree(close))) return;
    if (missing) close.focus();
    else desk.focusPage(tab.id, close.ownerDocument.activeElement);
  }, [focusToken, missing]);

  if (data === undefined) return null;
  const name = viewedName(data);
  return (
    <ViewerFrame
      form={form}
      active={active}
      title={name}
      closeLabel={t("commands.viewer.close")}
      onClose={() => run(tab.id, "viewer.close")}
      closeRef={closeButton}
      {...(onFocus === undefined ? {} : { onFocus })}
      onBlur={() => setLeftPage(false)}
      {...(failed
        ? { failure: { message: t("viewers.pageFailed"), retryLabel: t("viewers.retry"), onRetry: retry } }
        : {})}
      tools={TOOLS.filter(({ id }) => isEnabled(tab.id, id)).map(({ id, icon, label }) => (
        <IconButton key={id} label={t(label)} variant="ghost" onClick={() => run(tab.id, id)}>
          <Icon name={icon} />
        </IconButton>
      ))}
    >
      {missing ? (
        <div className="grid content-start p-4">
          <StatusMessage tone="error" text={t("viewers.missing")} detail="" />
        </div>
      ) : (
        <FrameSlot tabId={tab.id} label={name} enterable={!leftPage} onFocusLeave={focusClose}>
          <ViewerPlaceholder name={name} />
        </FrameSlot>
      )}
    </ViewerFrame>
  );
}

/** What is seen of a viewer while its page is not over it: loading, or gliding by on the phone. */
export function ViewerPlaceholder({ name }: { readonly name: string }) {
  return (
    <div aria-hidden="true" className="grid justify-items-center gap-2 p-4 text-center text-muted-fg">
      <Icon name="file" />
      <span className="wrap-anywhere">{name}</span>
    </div>
  );
}
