/** "Find": joins the search to its panel and to the text, where matches are marked and brought into view. */

import type { PageText, TextMatch } from "@fdash-app/plugin-sdk/web";
import { FoundMarks } from "./found-marks.ts";
import { SearchBar, type SearchElements } from "./search-bar.ts";
import type { TextPage } from "./text-page.ts";
import { TextSearch } from "./text-search.ts";
import type { ToolPanel } from "./tool-panel.ts";

/** Where in the view a match is shown that was not seen: with some of the text before it. */
const FRACTION = 0.3;

export interface SearchTool {
  readonly toggleCase: () => void;
}

export function searchTool(
  page: TextPage,
  text: PageText,
  panel: ToolPanel,
  elements: SearchElements,
): SearchTool {
  const { file, view, window } = page;
  const isSeen = (byte: number) => byte >= view.byteAt(0) && byte < view.byteAt(view.height);
  const search = new TextSearch({
    text,
    encoding: () => file.encoding,
    end: () => file.end,
    place: (last) => (last !== undefined && isSeen(last.byte) ? last.byte : view.place.byte),
    show: async ({ byte, bytes }: TextMatch) => {
      const { blocks } = view;
      const isLoaded = (blocks[0]?.from ?? 0) <= byte && byte < (blocks.at(-1)?.to ?? 0);
      const top = isLoaded ? view.topOf(byte) : undefined;
      if (top === undefined) await window.goTo({ byte, fraction: FRACTION });
      // The last row may be cut by the edge.
      else if (top < 0 || top > view.height * 0.9) view.moveTo({ byte, y: view.height * FRACTION });
      view.showAcross(byte, byte + bytes);
    },
  });
  const marks = new FoundMarks(file, view, search, text);
  const bar = new SearchBar(search, panel, elements, () => file.isSmall);
  search.onChanged = () => {
    bar.show();
    marks.draw();
  };
  page.onSeen(() => marks.draw());
  page.onAnew(() => search.clear());
  panel.onClosed = () => {
    const { current } = search;
    bar.end();
    search.clear();
    const found =
      current === undefined ? undefined : view.rangeOf(current.byte, current.byte + current.bytes);
    if (found === undefined) return;
    // Selected, so it can be copied and is still seen.
    const selection = document.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(found);
  };
  return { toggleCase: () => bar.toggleCase() };
}
