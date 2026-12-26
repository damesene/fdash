import type { ScreenDefinition } from "@fdash-app/plugin-sdk/screen";
import type { OpenScreenOptions } from "@fdash-app/plugin-sdk/testing";
import { Button, useWidthInRem } from "@fdash-app/ui-kit";
import {
  type CoreClient,
  OpenScreens,
  ScreenClient,
  type ScreenOption,
  type ScreenSplits,
} from "@fdash-app/web-core";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { CoreClientProvider } from "../../../apps/web/src/features/core-client-context.tsx";
import { ScreensProvider } from "../../../apps/web/src/features/screens/screens-context.ts";
import { ScreenBoundary } from "../../../apps/web/src/ui/screens/screen-boundary.tsx";
import { ScreenDrawing } from "../../../apps/web/src/ui/screens/screen-drawing.tsx";
import { PreviewCore } from "./preview-core.ts";

const SCREEN = {
  id: "preview",
  pluginId: "preview",
  pluginName: "Preview",
  pluginVersion: "0",
} as ScreenOption;

const moved = new Map<string, number | undefined>();
/** As long as the page lives, also when the author saves the file. */
const SPLITS: ScreenSplits = {
  get: (screen) => moved.get(screen),
  set: (screen, share) => moved.set(screen, share),
};

/** One screen with one sample, drawn by the same components as in fdash. */
export function PreviewScreen(props: {
  readonly name: string;
  readonly definition: ScreenDefinition;
  readonly sample: OpenScreenOptions;
}) {
  const { name, definition, sample } = props;
  const [turn, setTurn] = useState(0);
  const { core, screen } = useMemo(() => start(definition, sample, turn), [definition, sample, turn]);
  useEffect(() => {
    screen.start();
    return () => screen.close();
  }, [screen]);
  const { phase, view } = useSyncExternalStore(screen.subscribe, screen.snapshot);
  const place = useRef<HTMLDivElement>(null);
  const width = useWidthInRem(place);
  const context = useMemo(
    () => ({
      screenOf: () => SCREEN,
      open: new OpenScreens(() => screen),
      mouse: "standard" as const,
      splits: SPLITS,
    }),
    [screen],
  );
  return (
    <CoreClientProvider client={core.client as CoreClient}>
      <ScreensProvider value={context}>
        {/* biome-ignore lint/a11y/useSemanticElements: as in the tab of fdash, it holds a whole screen. */}
        <div
          ref={place}
          role="group"
          aria-label={name}
          className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-list-bg"
        >
          {phase.kind === "ended" ? (
            <div className="grid place-content-center gap-2 p-4" role="alert">
              {phase.error?.message ?? "The screen ended."}
              <Button onClick={() => setTurn(turn + 1)}>Open again</Button>
            </div>
          ) : view === undefined || width === undefined ? (
            <p className="p-4 text-muted-fg">Opening…</p>
          ) : (
            <ScreenBoundary client={screen}>
              <ScreenDrawing tabId="preview" screen={SCREEN} client={screen} view={view} width={width} />
            </ScreenBoundary>
          )}
        </div>
      </ScreensProvider>
    </CoreClientProvider>
  );
}

/** `turn`: each opening is a new one. */
function start(definition: ScreenDefinition, sample: OpenScreenOptions, turn: number) {
  let sessions = 0;
  const core = new PreviewCore(definition, sample, (jobs) => screen.jobsChanged(jobs));
  const screen = new ScreenClient({
    client: core.client,
    pluginId: SCREEN.pluginId,
    screenId: SCREEN.id,
    host: core.host,
    schedule: (ms, run) => {
      const timer = setTimeout(run, ms);
      return () => clearTimeout(timer);
    },
    newId: () => {
      sessions += 1;
      return `${turn} ${sessions}`;
    },
  });
  return { core, screen };
}
