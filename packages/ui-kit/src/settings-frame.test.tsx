// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BackEntryProvider } from "./back-entry.tsx";
import { SettingsFrame } from "./settings-frame.tsx";
import { type InputDensity, UiRoot } from "./ui-root.tsx";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const ITEMS = [
  { id: "look", label: "Appearance", hint: "Theme, dates", icon: "appearance" },
  { id: "files", label: "Files and tabs", hint: "Lists", icon: "filesAndTabs" },
  { id: "plugins", label: "Plugins", icon: "plugins", separated: true, attention: "1 update" },
] as const;

function Example({ onClose }: { readonly onClose: () => void }) {
  const [current, setCurrent] = useState<string>("look");
  const [open, setOpen] = useState(false);
  const [detail, setDetail] = useState(false);
  const [query, setQuery] = useState("");
  const item = ITEMS.find((one) => one.id === current) ?? ITEMS[0];
  return (
    <SettingsFrame
      title="Settings"
      onClose={onClose}
      closeLabel="Close"
      navLabel="Categories"
      items={ITEMS.map((one) =>
        query !== "" && one.id === "files" ? { ...one, found: { count: 2, label: "2 results" } } : one,
      )}
      current={current}
      onSelect={(id) => {
        setCurrent(id);
        setQuery("");
        setDetail(false);
        setOpen(true);
      }}
      pageOpen={open}
      list={{ label: "All settings", onShow: () => setOpen(false) }}
      search={{
        label: "Search settings",
        value: query,
        onChange: setQuery,
        clearLabel: "Clear search",
        shortcut: "Ctrl+F",
      }}
      page={{
        id: detail ? "detail" : current,
        title: query === "" ? (detail ? "Detail" : item.label) : `Results for ${query}`,
        back: detail ? { label: "Back to Plugins", onBack: () => setDetail(false) } : undefined,
        scope: {
          label: "Values for",
          options: [{ id: "everywhere", label: "Everywhere" }],
          value: "everywhere",
          onSelect: () => undefined,
        },
        content: (
          <button type="button" onClick={() => setDetail(true)}>
            Content of {current}
          </button>
        ),
      }}
      status="Saved"
    />
  );
}

/** Renders the frame `width` px wide; `back` presses the environment's Back. */
function show(input: InputDensity, width: number) {
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(width);
  const entries: (() => void)[] = [];
  const onClose = vi.fn<() => void>();
  render(
    <BackEntryProvider
      addBackEntry={(onBack) => {
        entries.push(onBack);
        return () => void (entries.includes(onBack) && entries.splice(entries.indexOf(onBack), 1));
      }}
    >
      <UiRoot input={input} theme="system">
        <Example onClose={onClose} />
      </UiRoot>
    </BackEntryProvider>,
  );
  return { onClose, back: () => act(() => entries.pop()?.()) };
}

const field = () => screen.getByRole("searchbox", { name: "Search settings" });
/** In one column its name goes on with what it holds. */
const category = (name: string) => screen.getByRole("button", { name: new RegExp(`^${name}`) });
const heading = (name: string) => screen.queryByRole("heading", { name, level: 2 });
const focused = () => screen.getByRole("dialog").ownerDocument.activeElement;

describe("SettingsFrame with room for two columns", () => {
  it("shows the list with the current category and its page side by side", () => {
    show("fine", 1000);
    expect(screen.getByRole("dialog", { name: "Settings" })).toBeTruthy();
    expect(category("Appearance").getAttribute("aria-current")).toBe("page");
    expect(heading("Appearance")).not.toBeNull();
    expect(category("Plugins").getAttribute("aria-description")).toBe("1 update");
    expect(screen.getByRole("status").textContent).toBe("Saved");
    fireEvent.click(category("Files and tabs"));
    expect(category("Files and tabs").getAttribute("aria-current")).toBe("page");
    expect(heading("Files and tabs")).not.toBeNull();
  });

  it("starts in the search with a mouse and on the heading with a finger", () => {
    show("fine", 1000);
    expect(focused()).toBe(field());
    cleanup();
    show("coarse", 1000);
    expect(focused()).toBe(heading("Appearance"));
  });

  it("walks through the categories with the arrow keys and shows each", () => {
    show("fine", 1000);
    fireEvent.keyDown(field(), { key: "ArrowDown" });
    expect(focused()).toBe(category("Appearance"));
    fireEvent.keyDown(category("Appearance"), { key: "ArrowDown" });
    expect(focused()).toBe(category("Files and tabs"));
    expect(heading("Files and tabs")).not.toBeNull();
    fireEvent.keyDown(category("Files and tabs"), { key: "End" });
    expect(heading("Plugins")).not.toBeNull();
    fireEvent.keyDown(category("Plugins"), { key: "ArrowDown" });
    expect(focused()).toBe(category("Plugins"));
  });

  it("clears the search with the first Escape and closes with the second", () => {
    const { onClose } = show("fine", 1000);
    fireEvent.change(field(), { target: { value: "size" } });
    expect(heading("Results for size")).not.toBeNull();
    expect(category("Files and tabs").getAttribute("aria-description")).toBe("2 results");
    expect(category("Appearance").getAttribute("aria-current")).toBeNull();
    fireEvent.keyDown(field(), { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
    expect((field() as HTMLInputElement).value).toBe("");
    fireEvent.keyDown(field(), { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("goes to the search with Ctrl+F from anywhere in it", () => {
    show("fine", 1000);
    category("Plugins").focus();
    fireEvent.keyDown(category("Plugins"), { key: "f", ctrlKey: true });
    expect(focused()).toBe(field());
  });
});

describe("SettingsFrame with room for one column", () => {
  it("shows the list first, then the page in its place, and moves the focus along", () => {
    show("coarse", 390);
    expect(heading("Appearance")).toBeNull();
    expect(category("Appearance").textContent).toContain("Theme, dates");
    fireEvent.click(category("Files and tabs"));
    expect(screen.queryByRole("navigation")).toBeNull();
    expect(focused()).toBe(heading("Files and tabs"));
    fireEvent.click(screen.getByRole("button", { name: "All settings" }));
    expect(focused()).toBe(category("Files and tabs"));
  });

  it("goes back one step at a time", () => {
    const { onClose, back } = show("coarse", 390);
    fireEvent.click(category("Plugins"));
    fireEvent.click(screen.getByRole("button", { name: "Content of plugins" }));
    expect(heading("Detail")).not.toBeNull();
    back();
    expect(heading("Plugins")).not.toBeNull();
    back();
    expect(screen.getByRole("navigation", { name: "Categories" })).toBeTruthy();
    expect(onClose).not.toHaveBeenCalled();
    back();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("shows what a search finds below its field, which stays", () => {
    show("coarse", 390);
    const typed = field();
    fireEvent.change(typed, { target: { value: "size" } });
    expect(field()).toBe(typed);
    expect(screen.queryByRole("navigation")).toBeNull();
    expect(screen.getByRole("button", { name: "Content of look" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(screen.getByRole("navigation", { name: "Categories" })).toBeTruthy();
  });

  it("opens the search from a page with Ctrl+F", () => {
    show("fine", 390);
    fireEvent.click(category("Appearance"));
    fireEvent.keyDown(heading("Appearance") as HTMLElement, { key: "f", ctrlKey: true });
    expect(focused()).toBe(field());
  });
});
