/** The window buttons' colours per system theme. */
export interface TitleBarColors {
  readonly color: string;
  readonly symbolColor: string;
}

/**
 * The header's colours of theme.css (`--fd-tabs-bg`, `--fd-fg`) until the page sends its own; the
 * main process cannot read CSS, so `tooling/architecture/src/desktop-title-bar.test.ts` compares
 * these with theme.css.
 */
export const TITLE_BAR_COLORS: Readonly<Record<"light" | "dark", TitleBarColors>> = {
  light: { color: "#d9dee5", symbolColor: "#1c2128" },
  dark: { color: "#181b20", symbolColor: "#e1e5ea" },
};
