import type { ScreenPreviews } from "@fdash-app/plugin-sdk/testing";
import { Select, UiRoot } from "@fdash-app/ui-kit";
import { useState } from "react";
import { I18nextProvider } from "react-i18next";
import { createI18n } from "../../../apps/web/src/i18n/i18n.ts";
import { PreviewScreen } from "./preview-screen.tsx";

const SIZES = {
  desktop: { label: "Whole window", input: "fine", size: { width: "100%", height: "100%" } },
  half: { label: "Half of a window (640)", input: "fine", size: { width: 640, height: "100%" } },
  phone: {
    label: "Phone (390 x 844)",
    input: "coarse",
    size: { width: 390, height: 844, maxHeight: "100%" },
  },
} as const;
type Size = keyof typeof SIZES;
type Theme = "light" | "dark";

/** What is shown now, kept in the address so that it stays when the page loads again after a save. */
function useChoice(key: string, all: readonly string[]): readonly [string, (value: string) => void] {
  const [value, setValue] = useState(() => new URLSearchParams(window.location.search).get(key) ?? "");
  const shown = all.includes(value) ? value : (all[0] ?? "");
  const choose = (next: string) => {
    const search = new URLSearchParams(window.location.search);
    search.set(key, next);
    window.history.replaceState(null, "", `?${search}`);
    setValue(next);
  };
  return [shown, choose];
}

const i18n = createI18n();

/** The chosen screen with the chosen sample, in the theme and the size of the bar above it. */
export function PreviewPage({ previews }: { readonly previews: ScreenPreviews }) {
  const names = Object.keys(previews);
  const [name, setName] = useChoice("screen", names);
  const preview = previews[name];
  const samples = Object.keys(preview?.samples ?? {});
  const [sample, setSample] = useChoice("sample", samples);
  const [theme, setTheme] = useChoice("theme", ["dark", "light"]);
  const [size, setSize] = useChoice("size", Object.keys(SIZES));
  const { input, size: box } = SIZES[size as Size];
  if (preview === undefined) return <p>The file has no screens to show.</p>;
  return (
    <I18nextProvider i18n={i18n}>
      <UiRoot input={input} theme={theme as Theme} density="comfortable" className="flex h-full flex-col">
        <div className="flex shrink-0 gap-2 border-b border-border bg-header-bg p-2">
          <Choice label="Screen" value={name} options={names} onChange={setName} />
          <Choice label="Sample" value={sample} options={samples} onChange={setSample} />
          <Choice label="Theme" value={theme} options={["dark", "light"]} onChange={setTheme} />
          <Choice label="Size" value={size} options={Object.keys(SIZES)} onChange={setSize} />
        </div>
        <div className="flex min-h-0 flex-1 justify-center bg-list-bg text-fg">
          <div className="flex min-h-0 min-w-0 flex-col" style={box}>
            <PreviewScreen
              key={`${name} ${sample}`}
              name={name}
              definition={preview.screen}
              sample={preview.samples[sample] ?? {}}
            />
          </div>
        </div>
      </UiRoot>
    </I18nextProvider>
  );
}

function Choice(props: {
  readonly label: string;
  readonly value: string;
  readonly options: readonly string[];
  readonly onChange: (value: string) => void;
}) {
  const { label, value, options, onChange } = props;
  return (
    <Select
      aria-label={label}
      title={label}
      className="w-auto"
      value={value}
      onChange={(event) => onChange(event.target.value)}
    >
      {options.map((option) => (
        <option key={option} value={option}>
          {SIZES[option as Size]?.label ?? option}
        </option>
      ))}
    </Select>
  );
}
