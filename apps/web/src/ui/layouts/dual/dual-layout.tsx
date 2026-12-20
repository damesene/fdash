import type { LayoutProps } from "../layout-props.ts";
import { ShellFrame } from "../shell-frame.tsx";
import { DesktopHeader } from "./desktop-header.tsx";
import { FunctionKeys } from "./function-keys.tsx";
import { Panel } from "./panel.tsx";

/**
 * The dual layout (brief 11.2, 11.6): the desktop header, two panels side by side and the
 * function-key bar.
 */
export function DualLayout({ frame, header, workspace: model, bar }: LayoutProps) {
  const { workspace, views, signals, quick } = model;
  return (
    <ShellFrame slots={frame} header={<DesktopHeader {...header} />} bar={<FunctionKeys {...bar} />}>
      <main className="grid min-h-0 min-w-0 flex-1 grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        {([0, 1] as const).map((panel) => (
          <Panel
            key={panel}
            index={panel}
            panel={workspace.panels[panel]}
            active={workspace.activePanel === panel}
            view={views[panel]}
            roots={model.roots}
            formats={model.settings}
            quickSearch={quick?.panel === panel ? quick.query : null}
            focusToken={signals.focusTokens[panel]}
            message={signals.messages[panel]}
            editToken={signals.editTokens[panel]}
            onLongPress={model.onLongPress}
            dropTabId={null}
            viewportWidth={model.viewportWidth}
            {...model.listEvents(panel)}
            {...model.handlers(panel)}
          />
        ))}
      </main>
    </ShellFrame>
  );
}
