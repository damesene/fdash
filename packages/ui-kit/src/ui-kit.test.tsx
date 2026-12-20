// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { RootList } from "./root-list.tsx";
import { StatusMessage } from "./status-message.tsx";

// Component tests find elements by role and accessible name only (docs/testing.md).

afterEach(cleanup);

describe("RootList", () => {
  const roots = [
    { id: "media", label: "Media", writable: true },
    { id: "backup", label: "Backup", writable: false },
  ];

  it("offers one button per root, with read-only roots named as such", () => {
    render(<RootList roots={roots} onOpen={() => undefined} />);
    const list = screen.getByRole("list", { name: "Roots" });
    expect(within(list).getAllByRole("button")).toHaveLength(2);
    expect(within(list).getByRole("button", { name: "Media" })).toBeDefined();
    expect(within(list).getByRole("button", { name: /^Backup.*read-only$/ })).toBeDefined();
  });

  it("reports the chosen root through onOpen", () => {
    const opened: string[] = [];
    render(<RootList roots={roots} onOpen={(id) => opened.push(id)} />);
    fireEvent.click(screen.getByRole("button", { name: /^Backup/ }));
    expect(opened).toEqual(["backup"]);
  });

  it("explains an empty configuration", () => {
    render(<RootList roots={[]} onOpen={() => undefined} />);
    expect(screen.queryByRole("list", { name: "Roots" })).toBeNull();
    expect(screen.getByRole("status").textContent).toContain("No roots are configured");
  });
});

describe("StatusMessage", () => {
  it("announces errors as alerts and other messages as status", () => {
    render(<StatusMessage tone="error" title="Offline" detail="Retrying" />);
    expect(screen.getByRole("alert").textContent).toContain("Retrying");
    cleanup();
    render(<StatusMessage tone="info" title="Loading" />);
    expect(screen.getByRole("status").textContent).toContain("Loading");
  });
});
