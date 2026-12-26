// @vitest-environment happy-dom
import { cleanup, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, expect, it } from "vitest";
import { FrameDesk } from "../../features/frames/frame-desk.ts";
import { FrameDeskProvider } from "../../features/frames/frame-desk-context.ts";
import { DIALOG_OF_TAB } from "./screen-buttons.tsx";
import { usePlaceOfUser } from "./use-place-of-user.ts";

afterEach(cleanup);

function Screen() {
  const place = useRef<HTMLDivElement>(null);
  usePlaceOfUser("t1", place);
  return (
    <div ref={place}>
      <input aria-label="In the screen" />
    </div>
  );
}

it("takes the user out of a field of the tab's screen, and out of no other", () => {
  const desk = new FrameDesk();
  render(
    <FrameDeskProvider value={desk}>
      <Screen />
      <div role="dialog" aria-label="Of the screen">
        <p {...{ [DIALOG_OF_TAB]: "t1" }}>Sample</p>
        <input aria-label="In its dialog" />
      </div>
      <input aria-label="New name of a file" />
    </FrameDeskProvider>,
  );
  const isLeft = (name: string, tabId = "t1") => {
    const field = screen.getByRole("textbox", { name });
    field.focus();
    desk.leaveField(tabId);
    return field.ownerDocument.activeElement !== field;
  };
  expect(isLeft("In the screen")).toBe(true);
  expect(isLeft("In its dialog")).toBe(true);
  expect(isLeft("New name of a file")).toBe(false);
  expect(isLeft("In the screen", "t2")).toBe(false);
});
