import type { VfsPathDto } from "@fdash/contracts";
import { type DropContext, type DropTarget, uploadDropVerdict } from "@fdash/web-core";
import { useEffect, useRef, useState } from "react";
import type { DragEnvironment, DroppedFile } from "./drag-environment.ts";
import type { DropZones } from "./drop-zones.ts";

const sameTarget = (a: DropTarget | null, b: DropTarget | null) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Files dragged in from the computer (owner decision 2026-12-20): over a panel, a folder row, the
 * parent row or a tab, `uploadDropVerdict` says where they would go; that place is highlighted and
 * a drop uploads there. Elsewhere (the roots overview, a read-only folder) the browser shows "not
 * allowed". Returns the highlighted target.
 */
export function useFileDrop(
  environment: DragEnvironment | undefined,
  zones: DropZones,
  context: DropContext,
  onUpload: (targetDir: VfsPathDto, files: Promise<readonly DroppedFile[]>) => void,
): DropTarget | null {
  const [highlight, setHighlight] = useState<DropTarget | null>(null);
  const latest = useRef({ context, onUpload });
  latest.current = { context, onUpload };
  const shown = useRef<DropTarget | null>(null);

  useEffect(() => {
    if (environment === undefined) return undefined;
    const show = (target: DropTarget | null) => {
      if (sameTarget(shown.current, target)) return;
      shown.current = target;
      setHighlight(target);
    };
    const verdictAt = (x: number, y: number) => {
      const target = zones.targetAt(environment, latest.current.context.rowsOf, x, y);
      return target === null ? null : uploadDropVerdict(latest.current.context, target);
    };
    // The whole page listens: a drop outside the panels is refused rather than opened by the browser.
    return environment.watchFileDrags({
      over: (x, y) => {
        const verdict = verdictAt(x, y);
        show(verdict?.allowed === true ? verdict.highlight : null);
        return verdict?.allowed === true;
      },
      leave: () => show(null),
      drop: (x, y, files) => {
        const verdict = verdictAt(x, y);
        show(null);
        if (verdict?.allowed === true) latest.current.onUpload(verdict.targetDir, files);
      },
    });
  }, [environment, zones]);

  return highlight;
}
