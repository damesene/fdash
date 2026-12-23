// @vitest-environment happy-dom
import { API_VERSION } from "@fdash-app/contracts";
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { renderWithApp } from "../test-support/render.tsx";
import { AboutDialog } from "./about-dialog.tsx";

afterEach(cleanup);

/** The dialog's details as term and value pairs. */
function details(dialog: HTMLElement): Record<string, string> {
  const terms = within(dialog)
    .getAllByRole("term")
    .map((term) => term.textContent ?? "");
  const values = within(dialog)
    .getAllByRole("definition")
    .map((value) => value.textContent ?? "");
  return Object.fromEntries(terms.map((term, index) => [term, values[index] ?? ""]));
}

describe("AboutDialog", () => {
  it("names the author, links the source code and shows the core's and the API's versions", async () => {
    renderWithApp(<AboutDialog onClose={() => undefined} />, {
      health: async () => ({ ok: true, value: { status: "ok", version: "v0.9.0" } }),
    });
    const dialog = screen.getByRole("dialog", { name: "About fdash" });
    await waitFor(() => expect(details(dialog).Version).toBe("v0.9.0"));
    expect(details(dialog)).toEqual({
      Author: "Ondřej Slíva",
      Version: "v0.9.0",
      // The web app comes from a different build than the core here ("dev" in tests), so it is shown.
      "Web app": "dev",
      API: API_VERSION,
      Licence: "AGPL-3.0-or-later",
    });
    const source = within(dialog).getByRole("link", { name: "github.com/fdash-app/fdash" });
    expect(source.getAttribute("href")).toBe("https://github.com/fdash-app/fdash");
    expect(source.getAttribute("target")).toBe("_blank");
    expect(source.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("says the version is unknown while the core does not answer", () => {
    renderWithApp(<AboutDialog onClose={() => undefined} />, {
      health: async () => ({ ok: false, error: { kind: "network", message: "offline" } }),
    });
    const dialog = screen.getByRole("dialog", { name: "About fdash" });
    expect(details(dialog)).toEqual({
      Author: "Ondřej Slíva",
      Version: "unknown (the server did not answer)",
      API: API_VERSION,
      Licence: "AGPL-3.0-or-later",
    });
  });

  it("names the desktop app's version and the core's in the desktop app", async () => {
    renderWithApp(<AboutDialog onClose={() => undefined} desktopVersion="0.1.0" />, {
      health: async () => ({ ok: true, value: { status: "ok", version: "dev" } }),
    });
    const dialog = screen.getByRole("dialog", { name: "About fdash" });
    await waitFor(() => expect(details(dialog).Core).toBe("dev"));
    expect(details(dialog)).toEqual({
      Author: "Ondřej Slíva",
      "Desktop app": "0.1.0",
      Core: "dev",
      API: API_VERSION,
      Licence: "AGPL-3.0-or-later",
    });
  });
});
