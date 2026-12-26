import type { ScreenFile } from "@fdash-app/contracts";
import {
  Button,
  focusFirst,
  focusFrameHeader,
  focusIsFree,
  StatusMessage,
  useWidthInRem,
  ViewerFrame,
} from "@fdash-app/ui-kit";
import {
  PAGE_HEADER_COMMANDS,
  type ScreenClient,
  type ScreenOption,
  type ScreenSnapshot,
} from "@fdash-app/web-core";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { useDropState } from "../../features/drag/drop-zones.ts";
import { useFrameDesk } from "../../features/frames/frame-desk-context.ts";
import { useScreenClient } from "../../features/screens/screens-context.ts";
import { ScreenBoundary } from "../../ui/screens/screen-boundary.tsx";
import { DIALOG_OF_TAB } from "../../ui/screens/screen-buttons.tsx";
import { ScreenDrawing } from "../../ui/screens/screen-drawing.tsx";
import { HeaderTools } from "../header-tools.tsx";
import type { PageViewPlace } from "../page-view.tsx";

export interface ScreenPageProps extends PageViewPlace {
  readonly name: string;
  readonly screen: ScreenOption;
}

const NOT_STARTED: ScreenSnapshot = { phase: { kind: "opening" }, view: undefined };

/** A tab with a described screen of a plugin (ADR-0050): the header as of any page, and the screen drawn by fdash itself. */
export function ScreenPage({ tab, form, active, focusToken, onFocus, name, screen }: ScreenPageProps) {
  const { t } = useTranslation();
  const client = useScreenClient(tab.id);
  const snapshot = useSyncExternalStore(
    client?.subscribe ?? noChanges,
    client?.snapshot ?? (() => NOT_STARTED),
  );
  const place = useRef<HTMLDivElement>(null);
  const header = useRef<HTMLElement>(null);
  const width = useWidthInRem(place);
  const { phase, view } = snapshot;
  usePlaceOfUser(tab.id, place);
  const isDropTarget = useDroppedFiles(tab.id, place, client);
  useFocusToken({ place, header, focusToken, active, isDrawn: view !== undefined });
  return (
    <ViewerFrame
      form={form}
      active={active}
      title={name}
      headerRef={header}
      tools={<HeaderTools tabId={tab.id} commandIds={PAGE_HEADER_COMMANDS} />}
      {...(onFocus === undefined ? {} : { onFocus })}
    >
      {/* biome-ignore lint/a11y/useSemanticElements: a fieldset groups the controls of one form; this holds a whole screen. */}
      <div
        ref={place}
        role="group"
        aria-label={name}
        tabIndex={-1}
        data-drop-over={isDropTarget ? "" : undefined}
        className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-list-bg outline-none data-drop-over:outline-2 data-drop-over:-outline-offset-2 data-drop-over:outline-drop-outline data-drop-over:outline-dashed"
        // Tab goes through the controls of the screen, as in any form, and never to the other panel.
        onKeyDown={(event) => {
          if (event.key === "Tab") event.stopPropagation();
        }}
      >
        {phase.kind === "ended" ? (
          <EndedScreen client={client} phase={phase} />
        ) : view === undefined || client === undefined || width === undefined ? (
          <div className="p-4 text-muted-fg" role="status">
            {t("screens.opening")}
          </div>
        ) : (
          // While the plugin comes back buttons do nothing, but fields go on: what is typed is kept for it.
          <div
            className="flex min-h-0 min-w-0 flex-1 flex-col aria-busy:opacity-60"
            aria-busy={phase.kind !== "open"}
            // On its way to another window: what were typed now would be lost.
            inert={phase.kind === "moving"}
          >
            <ScreenBoundary client={client}>
              <ScreenDrawing tabId={tab.id} screen={screen} client={client} view={view} width={width} />
            </ScreenBoundary>
          </div>
        )}
      </div>
    </ViewerFrame>
  );
}

const noChanges = () => () => undefined;

function EndedScreen({
  client,
  phase,
}: {
  readonly client: ScreenClient | undefined;
  readonly phase: Extract<ScreenSnapshot["phase"], { kind: "ended" }>;
}) {
  const { t } = useTranslation();
  return (
    <div className="grid content-start justify-items-start gap-3 p-4">
      <StatusMessage tone="error" text={t("screens.ended")} detail={phase.error?.message ?? ""} />
      <div className="flex flex-wrap gap-2">
        <Button variant="primary" onClick={() => client?.retry(false)}>
          {t("screens.retry")}
        </Button>
        {phase.mayBeginAnew ? (
          <Button onClick={() => client?.retry(true)}>{t("screens.beginAnew")}</Button>
        ) : null}
      </div>
    </div>
  );
}

type Place = { readonly current: HTMLDivElement | null };

/** Whether the user is in the screen: only then may a preview open for it (ADR-0045). */
function usePlaceOfUser(tabId: string, place: Place) {
  const desk = useFrameDesk();
  // biome-ignore lint/correctness/useExhaustiveDependencies: `place` is a ref.
  useEffect(
    () =>
      desk.onHasUser(tabId, () => {
        const element = place.current;
        if (element === null || !element.ownerDocument.hasFocus()) return false;
        const { activeElement, body } = element.ownerDocument;
        const dialog = activeElement?.closest("[role=dialog]");
        const marked = dialog?.querySelector(`[${DIALOG_OF_TAB}]`)?.getAttribute(DIALOG_OF_TAB);
        if (marked === tabId) return true;
        const isIn = activeElement === null || activeElement === body || element.contains(activeElement);
        return isIn && element.closest("[inert], [aria-hidden=true]") === null;
      }),
    [desk, tabId],
  );
}

/** Files dropped on the screen go to the plugin. Answers whether some would be dropped now. */
function useDroppedFiles(tabId: string, place: Place, client: ScreenClient | undefined): boolean {
  const { zones, highlight } = useDropState();
  // biome-ignore lint/correctness/useExhaustiveDependencies: `place` is a ref.
  useEffect(() => {
    const element = place.current;
    if (element === null || client === undefined) return undefined;
    const give = (items: readonly ScreenFile[]) =>
      client.filesDropped(items.map(({ path, displayName, kind }) => ({ path, displayName, kind })));
    zones.page(tabId, { element, give });
    return () => zones.page(tabId, null);
  }, [zones, tabId, client]);
  return highlight?.kind === "page" && highlight.tabId === tabId;
}

/** The shell asks for the focus with a new token; a screen that is not drawn yet takes it once it is, if it is still free. */
function useFocusToken(options: {
  readonly place: Place;
  readonly header: { readonly current: HTMLElement | null };
  readonly focusToken: number;
  readonly active: boolean;
  readonly isDrawn: boolean;
}) {
  const { place, header, focusToken, isDrawn } = options;
  const served = useRef(0);
  const first = useRef(true);
  // biome-ignore lint/correctness/useExhaustiveDependencies: a new token asks for the focus; `active` only counts then.
  useEffect(() => {
    const [element, top] = [place.current, header.current];
    if (element === null || top === null || focusToken === 0 || served.current === focusToken) return;
    const isAsked = !first.current;
    first.current = false;
    if (!isAsked && !(options.active && focusIsFree(top))) {
      served.current = focusToken;
      return;
    }
    if (!isDrawn) {
      focusFrameHeader(top);
      return;
    }
    served.current = focusToken;
    const now = element.ownerDocument.activeElement;
    if (!element.contains(now)) focusFirst(element);
  }, [focusToken, isDrawn]);
}
