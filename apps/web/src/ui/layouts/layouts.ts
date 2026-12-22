import type { Layout } from "@fdash-app/web-core";
import type { ComponentType } from "react";
import { DualLayout } from "./dual/dual-layout.tsx";
import type { LayoutProps } from "./layout-props.ts";
import { SingleLayout } from "./single/single-layout.tsx";

/**
 * The one place that maps a layout (decided by the layout policy, brief 11.3) to the screen
 * composition that shows it. A new layout is a new composition and one entry here; no other
 * component knows which layout is shown (`tooling/architecture/src/layout-selection.test.ts`).
 */
export const LAYOUTS: Readonly<Record<Layout, ComponentType<LayoutProps>>> = {
  dual: DualLayout,
  single: SingleLayout,
};
