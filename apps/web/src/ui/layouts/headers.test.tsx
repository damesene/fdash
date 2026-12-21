// @vitest-environment happy-dom
import { FILE_COMMANDS, headerItems, JOB_COMMANDS, SHELL_COMMANDS } from "@fdash/web-core";
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import type { ComponentType } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { createI18n } from "../../i18n/i18n.ts";
import { renderWithApp } from "../../test-support/render.tsx";
import { iconOf } from "../command-icon.ts";
import { DesktopHeader } from "./dual/desktop-header.tsx";
import { headerActions } from "./header-actions.ts";
import type { HeaderModel } from "./layout-props.ts";
import { PhoneHeader } from "./single/phone-header.tsx";

afterEach(cleanup);

const { t } = createI18n();
function model(overrides: { readonly disabled?: readonly string[] } = {}) {
  const ran: string[] = [];
  const header: HeaderModel = {
    notice: null,
    connected: true,
    actions: headerActions(
      t,
      headerItems((id) => !(overrides.disabled ?? []).includes(id)),
      (id) => ({
        label: id,
        icon: iconOf(
          [...SHELL_COMMANDS, ...FILE_COMMANDS, ...JOB_COMMANDS].find((command) => command.id === id),
        ),
      }),
    ),
    run: (id) => void ran.push(id),
  };
  return { header, ran };
}

const HEADERS: readonly (readonly [string, ComponentType<HeaderModel>])[] = [
  ["DesktopHeader", DesktopHeader],
  ["PhoneHeader", PhoneHeader],
];

describe.each(HEADERS)("%s", (_name, Header) => {
  it("is headed by the app's name, next to the app icon", () => {
    renderWithApp(<Header {...model().header} />);
    expect(screen.getByRole("heading", { level: 1, name: "fdash" })).toBeTruthy();
  });

  it("disables a command that cannot run (upload while one runs) and shows the notice", () => {
    renderWithApp(<Header {...model({ disabled: ["file.upload"] }).header} notice="Uploading 2 files…" />);
    expect(screen.getByRole("button", { name: "Upload" })).toHaveProperty("disabled", true);
    expect(screen.getByRole("status").textContent).toBe("Uploading 2 files…");
  });

  it("offers the same commands by the same names and runs them by id", () => {
    const { header, ran } = model();
    renderWithApp(<Header {...header} />);
    for (const name of ["Upload", "Settings"]) {
      fireEvent.click(screen.getByRole("button", { name }));
    }
    expect(ran).toEqual(["file.upload", "settings.open"]);
  });

  it("has no Bookmarks or Jobs button: the path rows' stars and the jobs bar offer them", () => {
    renderWithApp(<Header {...model().header} />);
    expect(screen.queryByRole("button", { name: "Bookmarks" })).toBeNull();
    expect(screen.queryByRole("button", { name: /Jobs/ })).toBeNull();
  });

  it("says it reconnects while live events do not arrive", () => {
    renderWithApp(<Header {...model().header} connected={false} />);
    expect(screen.getAllByRole("status").map((status) => status.textContent)).toContain(
      "Connection lost, reconnecting…",
    );
  });
});

describe("the desktop header's commands", () => {
  it("draw the command's icon before the text, decorative (M4-27)", () => {
    renderWithApp(<DesktopHeader {...model().header} />);
    for (const name of ["Upload", "Settings"]) {
      const button = screen.getByRole("button", { name });
      expect(button.textContent).toBe(name);
      expect(within(button).getByTestId("leading-icon").getAttribute("aria-hidden")).toBe("true");
    }
  });
});

describe("the app icon", () => {
  it("stands before the title on desktop, decorative", () => {
    renderWithApp(<DesktopHeader {...model().header} />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("fdash");
    expect(screen.queryByRole("img", { name: "fdash" })).toBeNull();
  });

  it("is the title on a phone, named fdash", () => {
    renderWithApp(<PhoneHeader {...model().header} />);
    const heading = screen.getByRole("heading", { level: 1 });
    expect(heading.textContent).toBe("");
    expect(within(heading).getByRole("img", { name: "fdash" })).toBeTruthy();
  });
});
