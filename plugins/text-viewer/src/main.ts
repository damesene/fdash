import { openViewer, pageElement, READING_TEXT, viewerChrome } from "@fdash-app/plugin-sdk/web";
import { Follow } from "./follow.ts";
import { isLetter } from "./keys.ts";
import { TextPage } from "./text-page.ts";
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
  };
const followButton = element("follow");
const OPTION_NAMES = Object.keys(OPTIONS) as OptionName[];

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
  const options = new ViewOptions(opened.page);
  const show = (name: OptionName, isOn: boolean) => {
    const { button, className, when } = OPTIONS[name];
    button.setAttribute("aria-pressed", String(isOn));
    page.view.keepPlace(() => scroller.classList.toggle(className, isOn === when));
  };
  options.onChanged = show;
  options.onNotSaved = () => page.tell("The setting could not be saved.");
  for (const name of OPTION_NAMES)
    OPTIONS[name].button.addEventListener("click", () => void options.toggle(name));
  document.addEventListener("keydown", (event) => {
    if (event.target instanceof HTMLInputElement) return;
    const option = OPTION_NAMES.find((name) => isLetter(event, OPTIONS[name].letter, "Alt"));
    if (option !== undefined) void options.toggle(option);
    else if (isLetter(event, "o", "Alt")) void follow.toggle();
    else if (!page.key(event)) return;
    event.preventDefault();
  });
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
