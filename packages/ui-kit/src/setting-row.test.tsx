// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Select } from "./form.tsx";
import { SegmentedChoice } from "./segmented-choice.tsx";
import { SettingRow, SettingSection } from "./setting-row.tsx";
import { Switch } from "./switch.tsx";
import { Tag } from "./tag.tsx";

afterEach(cleanup);

describe("SettingRow", () => {
  it("names its control by the label and describes it by the explanation", () => {
    render(
      <SettingSection title="Formats">
        <SettingRow label="Dates" description="How dates are written">
          {(control) => <Select {...control} value="iso" onChange={() => undefined} />}
        </SettingRow>
      </SettingSection>,
    );
    const select = screen.getByRole("combobox", { name: "Dates", description: "How dates are written" });
    expect(screen.getByRole("region", { name: "Formats" }).contains(select)).toBe(true);
  });

  it("shows the other value in place of the explanation, the mark and the reset button", () => {
    const onReset = vi.fn<() => void>();
    const { container } = render(
      <SettingRow
        label="Touch sizes"
        found={{ start: 6, end: 11 }}
        description="Height of the rows"
        note={{ text: "Everywhere: Compact", spoken: "Changed for the phone, everywhere Compact" }}
        mark="Phone"
        reset={{ label: "Use the value of Everywhere", onReset }}
      >
        {(control) => <Switch {...control} checked onCheckedChange={() => undefined} />}
      </SettingRow>,
    );
    expect(
      screen.getByRole("switch", {
        name: "Touch sizes",
        description: "Changed for the phone, everywhere Compact",
      }),
    ).toBeTruthy();
    expect(container.textContent).toBe(
      "Touch sizesPhoneEverywhere: CompactChanged for the phone, everywhere Compact",
    );
    expect(container.innerHTML).toMatch(/Touch <mark[^>]*>sizes<\/mark>/);
    fireEvent.click(screen.getByRole("button", { name: "Use the value of Everywhere" }));
    expect(onReset).toHaveBeenCalledTimes(1);
    expect(container.contains(container.ownerDocument.activeElement)).toBe(true);
  });

  it("leads to the other values by its note", () => {
    const onSelect = vi.fn<() => void>();
    render(
      <SettingRow label="Touch sizes" note={{ text: "Phone: Comfortable", onSelect }}>
        {(control) => <Switch {...control} checked onCheckedChange={() => undefined} />}
      </SettingRow>,
    );
    expect(screen.getByRole("switch", { description: "Phone: Comfortable" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Phone: Comfortable" }));
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it("says why a value is not saved and tries again", () => {
    const onRetry = vi.fn<() => void>();
    render(
      <SettingRow label="Language" problem={{ text: "Not saved", retry: { label: "Try again", onRetry } }}>
        {(control) => <input {...control} />}
      </SettingRow>,
    );
    const field = screen.getByRole("textbox", { name: "Language", description: "Not saved" });
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByRole("alert").textContent).toContain("Not saved");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("is a group named by its label when it has several controls", () => {
    render(
      <SettingRow label="TMDB key" description="Never shown again" controls="several">
        <button type="button">Replace…</button>
      </SettingRow>,
    );
    const group = screen.getByRole("group", { name: "TMDB key", description: "Never shown again" });
    expect(group.contains(screen.getByRole("button", { name: "Replace…" }))).toBe(true);
  });
});

describe("Switch", () => {
  it("tells its state and asks for the other one", () => {
    const onCheckedChange = vi.fn<(checked: boolean) => void>();
    const { rerender } = render(<Switch label="Enabled" checked={false} onCheckedChange={onCheckedChange} />);
    const control = screen.getByRole("switch", { name: "Enabled", checked: false });
    fireEvent.click(control);
    expect(onCheckedChange).toHaveBeenLastCalledWith(true);
    rerender(<Switch label="Enabled" checked onCheckedChange={onCheckedChange} />);
    fireEvent.click(screen.getByRole("switch", { name: "Enabled", checked: true }));
    expect(onCheckedChange).toHaveBeenLastCalledWith(false);
  });
});

describe("SegmentedChoice", () => {
  it("is a group of radio buttons with the chosen one checked", () => {
    const onSelect = vi.fn<(id: string) => void>();
    const options = [
      { id: "all", label: "Everywhere" },
      { id: "phone", label: "Phone" },
    ];
    render(<SegmentedChoice label="Values for" options={options} value="all" onSelect={onSelect} />);
    expect(screen.getByRole("radiogroup", { name: "Values for" })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "Everywhere", checked: true })).toBeTruthy();
    fireEvent.click(screen.getByRole("radio", { name: "Phone", checked: false }));
    expect(onSelect).toHaveBeenCalledWith("phone");
  });
});

describe("Tag", () => {
  it("draws the two tones in different shapes: one filled, one outlined", () => {
    const { container } = render(
      <>
        <Tag text="Phone" tone="accent" />
        <Tag text="Built in" tone="neutral" />
      </>,
    );
    const [accent, neutral] = container.innerHTML.split("</span>");
    expect(accent).toMatch(/border-transparent bg-selected-bg.*Phone/);
    expect(neutral).toMatch(/border-control-border.*Built in/);
    expect(neutral).not.toContain("bg-");
  });
});
