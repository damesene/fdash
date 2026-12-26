import {
  openViewer,
  type PageText,
  pageElement,
  READING_TEXT,
  viewerChrome,
} from "@fdash-app/plugin-sdk/web";
import { Follow } from "./follow.ts";
import { GoToLine } from "./go-to-line.ts";
import { isLetter } from "./keys.ts";
import { LineColumn } from "./line-column.ts";
import { LineNumbers } from "./line-numbers.ts";
import { searchTool } from "./search-tool.ts";
import { TextPage } from "./text-page.ts";
import { ToolPanel, ToolPanels } from "./tool-panel.ts";
import { type OptionName, ViewOptions } from "./view-options.ts";

/**
 * The text viewer's page (brief 8.7). A small file is read whole and the browser scrolls it; of a large one only the text around
 * what is seen is loaded (`TextWindow`), and a bar of the page's own stands for all of it. fdash's keys (Escape, F3) and theme
 * reach it through the SDK, as does the page shell (header, status, note, Retry, focus).
 */

const element = <T extends HTMLElement>(id: string) => pageElement<T>(document, id);
const scroller = element("scroller");
const chrome = viewerChrome({
  status: element("status"),
  notice: element("notice"),
  retry: element<HTMLButtonElement>("retry"),
});

/** The button of each option, its key (with Alt), and the class of the text that goes with one of its values. */
const OPTIONS: Record<OptionName, { button: HTMLElement; letter: string; className: string; when: boolean }> =
  {
    wordWrap: { button: element("wrap"), letter: "z", className: "nowrap", when: false },
    lineNumbers: { button: element("numbers"), letter: "n", className: "numbers", when: true },
  };
const panels = new ToolPanels(() => scroller.focus());
const findPanel = {
  row: element("find-panel"),
  field: element<HTMLInputElement>("find-field"),
  opener: element("find"),
  closer: element("find-close"),
  outcome: element("find-outcome"),
};
const linePanel = {
  row: element("line-panel"),
  field: element<HTMLInputElement>("line-field"),
  opener: element("line"),
  closer: element("line-close"),
  outcome: element("line-outcome"),
};
const followButton = element("follow");
const OPTION_NAMES = Object.keys(OPTIONS) as OptionName[];

/** The column of line numbers, kept up to date with the text. */
function numberColumn(page: TextPage, text: PageText): LineColumn {
  const { file, view } = page;
  const numbers = new LineNumbers({
    blocks: () => view.blocks,
    start: () => file.start,
    encoding: () => file.encoding,
    text,
  });
  const column = new LineColumn(scroller, file, view, numbers);
  numbers.onChanged = () => page.update();
  page.onSeen(() => column.draw());
  page.detail = () => column.detail;
  return column;
}

/** The panel "Go to line". */
function lineTool(page: TextPage, text: PageText, column: LineColumn): ToolPanel {
  const panel = new ToolPanel(panels, linePanel);
  const goToLine = new GoToLine(
    {
      text,
      encoding: () => page.file.encoding,
      goTo: async ({ byte, line }) => {
        if (await page.window.goTo({ byte, fraction: 0 })) column.learn(byte, line);
        scroller.scrollLeft = 0;
      },
    },
    panel,
    element("line-stop"),
  );
  panel.onEnter = (typed) => void goToLine.go(typed);
  element("line-go").addEventListener("click", () => void goToLine.go(linePanel.field.value));
  return panel;
}

async function start(): Promise<void> {
  const opened = await openViewer(window, { region: scroller, chrome, noFile: "No file to show." });
  if (opened === undefined) return;
  chrome.status(READING_TEXT);
  const page = new TextPage(
    opened,
    {
      scroller,
      text: element("text"),
      measuring: element("measuring"),
      place: element("place"),
      selected: element("selected"),
      down: { bar: element("bar"), thumb: element("thumb"), label: element("bar-label") },
      across: { bar: element("lower-bar"), thumb: element("lower-thumb"), label: element("lower-label") },
    },
    chrome,
  );
  const text = opened.page.text(opened.file.path);
  const column = numberColumn(page, text);
  const find = new ToolPanel(panels, findPanel);
  const search = searchTool(page, text, find, {
    field: findPanel.field,
    previous: element("find-previous"),
    next: element("find-next"),
    matchCase: element("find-case"),
    stop: element("find-stop"),
  });
  const options = new ViewOptions(opened.page);
  const show = (name: OptionName, isOn: boolean) => {
    const { button, className, when } = OPTIONS[name];
    button.setAttribute("aria-pressed", String(isOn));
    page.view.keepPlace(() => scroller.classList.toggle(className, isOn === when));
    if (name === "lineNumbers") column.isOn = isOn;
  };
  options.onChanged = show;
  options.onNotSaved = () => page.tell("The setting could not be saved.");
  for (const name of OPTION_NAMES)
    OPTIONS[name].button.addEventListener("click", () => void options.toggle(name));
  document.addEventListener("keydown", (event) => {
    if (isLetter(event, "f", "Ctrl")) {
      event.preventDefault();
      find.open();
      return;
    }
    if (find.isOpen && isLetter(event, "c", "Alt")) {
      event.preventDefault();
      search.toggleCase();
      return;
    }
    if (event.target instanceof HTMLInputElement) return;
    const option = OPTION_NAMES.find((name) => isLetter(event, OPTIONS[name].letter, "Alt"));
    if (option !== undefined) void options.toggle(option);
    else if (isLetter(event, "g", "Ctrl")) goToLine.open();
    else if (isLetter(event, "o", "Alt")) void follow.toggle();
    else if (!page.key(event)) return;
    event.preventDefault();
  });
  const goToLine = lineTool(page, text, column);
  const follow = new Follow({
    end: () => page.file.end,
    isAt: (end) => page.window.isAt(end),
    isSeen: () => isShown && document.visibilityState === "visible",
    refresh: () => page.bytes.refresh(),
    toEnd: () => page.window.goToEnd(),
    startAnew: () => page.open({ byte: Number.MAX_SAFE_INTEGER, fraction: 1 }),
    tell: (news) => page.tell(news),
    fail: (error) => page.fail(error),
  });
  page.onReplaced = () => follow.takeReplaced();
  let isShown = opened.page.shown;
  opened.page.onContext(({ shown }) => {
    isShown = shown;
    follow.look();
  });
  document.addEventListener("visibilitychange", () => follow.look());
  page.onSeen(() => follow.look());
  follow.onChanged = (isOn) => followButton.setAttribute("aria-pressed", String(isOn));
  followButton.addEventListener("click", () => void follow.toggle());
  // How the text looks is known before it is painted.
  await options.load();
  for (const name of OPTION_NAMES) show(name, options.isOn(name));
  await page.open();
}

void start();
