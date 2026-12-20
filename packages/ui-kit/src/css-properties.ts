/**
 * Lets `style` set CSS custom properties (`style={{ "--row-top": "28px" }}`), the only kind of
 * inline style components use (AGENTS.md "Styling": runtime values are custom properties read by
 * classes). Imported by `index.ts`, so every user of ui-kit gets it.
 */
import "react";

declare module "react" {
  interface CSSProperties {
    [variable: `--${string}`]: string | number | undefined;
  }
}
