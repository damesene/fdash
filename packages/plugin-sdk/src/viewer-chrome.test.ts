import { describe, expect, it } from "vitest";
import { pageElement, READING_TEXT, viewerChrome } from "./viewer-chrome.ts";

function elements() {
  let onClick: () => void = () => undefined;
  const status = { textContent: READING_TEXT as string | null, hidden: false };
  const notice = { textContent: "" as string | null, hidden: true };
  const retry = {
    hidden: true,
    addEventListener: (_type: "click", listener: () => void) => {
      onClick = listener;
    },
  };
  return { status, notice, retry, click: () => onClick() };
}

describe("viewerChrome (the header every viewer page shares)", () => {
  it("shows a failure with Retry, and Retry hides it, says Reading… and calls the page", () => {
    const page = elements();
    const chrome = viewerChrome(page);
    let retried = 0;
    chrome.onRetry(() => {
      retried += 1;
    });
    chrome.fail("The file could not be read: HTTP 500", { retry: true, status: "Not read" });
    expect(page.notice).toEqual({ textContent: "The file could not be read: HTTP 500", hidden: false });
    expect(page.status.textContent).toBe("Not read");
    expect(page.retry.hidden).toBe(false);
    page.click();
    expect(retried).toBe(1);
    expect(page.notice.hidden).toBe(true);
    expect(page.retry.hidden).toBe(true);
    expect(page.status.textContent).toBe(READING_TEXT);
  });

  it("offers no Retry for a failure that a retry cannot fix, and keeps the status unless told", () => {
    const page = elements();
    const chrome = viewerChrome(page);
    chrome.status("Page 1 of 2");
    chrome.fail("This file could not be read as a PDF document.");
    expect(page.retry.hidden).toBe(true);
    expect(page.status.textContent).toBe("Page 1 of 2");
  });

  it("shows and hides a note, and clear hides the note and Retry", () => {
    const page = elements();
    const chrome = viewerChrome(page);
    chrome.note("This file is not valid UTF-8: shown as Windows-1252.");
    expect(page.notice.hidden).toBe(false);
    chrome.note(undefined);
    expect(page.notice).toEqual({ textContent: "", hidden: true });
    chrome.fail("x", { retry: true });
    chrome.clear();
    expect(page.notice.hidden).toBe(true);
    expect(page.retry.hidden).toBe(true);
  });
});

describe("pageElement", () => {
  it("answers the element and throws for a page without it (a bug)", () => {
    const found = { id: "status" };
    const document = { getElementById: (id: string) => (id === "status" ? found : null) };
    expect(pageElement<typeof found>(document, "status")).toBe(found);
    expect(() => pageElement(document, "notice")).toThrow("The page has no #notice");
  });
});
