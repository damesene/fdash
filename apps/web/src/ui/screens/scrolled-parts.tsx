import { useScrollPlace } from "@fdash-app/ui-kit";
import { type Block, idsOfBlocks } from "@fdash-app/web-core";
import { type ReactNode, useRef } from "react";
import { placeId, useListPlaces } from "../../features/panel/list-places-context.tsx";

/** Parts of a screen below each other that scroll together. The place is kept with the tab, for the same `blocks`. */
export function ScrolledParts({
  tabId,
  name,
  blocks,
  children,
}: {
  readonly tabId: string;
  /** Which of the areas in the tab it is. */
  readonly name: string;
  readonly blocks: readonly Block[];
  readonly children: ReactNode;
}) {
  const area = useRef<HTMLDivElement>(null);
  const places = useListPlaces();
  const content = idsOfBlocks(blocks).join(" ");
  useScrollPlace(area, places === null ? undefined : { id: placeId(tabId, name), content, places });
  return (
    <div
      ref={area}
      className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-x-hidden overflow-y-auto p-3"
    >
      {children}
    </div>
  );
}
