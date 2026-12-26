import type { ScreenClient } from "@fdash-app/web-core";
import { Component, type ReactNode } from "react";

interface Props {
  readonly client: ScreenClient;
  readonly children: ReactNode;
}

/**
 * Around the drawing of a plugin's screen: what a description breaks in it ends this screen with the reason, and fdash goes on.
 * The screen is drawn again when the user opens it again.
 */
export class ScreenBoundary extends Component<Props, { readonly isBroken: boolean }> {
  override state = { isBroken: false };

  static getDerivedStateFromError = () => ({ isBroken: true });

  override componentDidCatch(error: unknown): void {
    this.props.client.notDrawn(error instanceof Error ? error.message : String(error));
  }

  override render(): ReactNode {
    return this.state.isBroken ? null : this.props.children;
  }
}
