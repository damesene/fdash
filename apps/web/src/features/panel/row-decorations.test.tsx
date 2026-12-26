// @vitest-environment happy-dom

import { USER_SETTINGS_DEFAULTS, type UserSettingsDto } from "@fdash-app/contracts";
import type { RowLeading } from "@fdash-app/ui-kit";
import type { Row } from "@fdash-app/web-core";
import { act, cleanup, render } from "@testing-library/react";
import { createElement, type ReactNode, useEffect } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { useModules } from "../../modules/use-modules.ts";
import type { RowDecoratorProps, WebModule } from "../../modules/web-module.ts";
import { fakePlatform } from "../../test-support/fake-platform.ts";
import { renderHookWithApp } from "../../test-support/render.tsx";
import { WorkspaceStore } from "../workspace/workspace-store.ts";
import {
  type RowDecorations,
  RowDecorationsProvider,
  useRowDecorations,
} from "./row-decorations-context.tsx";

afterEach(cleanup);

const row = (name: string) =>
  ({ name, displayName: name, kind: "file", mtimeMs: 0, path: { rootId: "w", segments: [name] } }) as Row;
const ROWS = [row("a"), row("b"), row("c")];

/** A leading visual that says which module drew it. */
const by =
  (id: string): RowLeading =>
  () =>
    id;

/** Decorates the rows at `indexes` with its module's mark while its device setting `on` is on. */
function Decorator({
  id,
  indexes,
  setting,
  report,
}: RowDecoratorProps & { readonly id: string; readonly indexes: readonly number[] }) {
  const on = setting("on");
  useEffect(
    () => report(on ? (index) => (indexes.includes(index) ? by(id) : undefined) : undefined),
    [on, report, id, indexes],
  );
  return null;
}

/** A module decorating the rows at `indexes`. */
function decorating(id: string, indexes: readonly number[]): WebModule {
  return {
    id,
    create: () => ({
      subscribe: () => () => undefined,
      rowDecorator: (props) => createElement(Decorator, { ...props, id, indexes }),
    }),
  };
}

function List({ onLeading }: { readonly onLeading: (drawn: readonly ReactNode[]) => void }) {
  const { decorators, leadingOf } = useRowDecorations(ROWS, [0]);
  onLeading(ROWS.map((_, index) => leadingOf(index)?.(null, undefined) ?? null));
  return <>{decorators}</>;
}

describe("row decorations", () => {
  it("draw the first module's decoration of a row, each module reading its own setting", async () => {
    const modules = renderHookWithApp(() =>
      useModules(new WorkspaceStore(), fakePlatform().platform, [
        decorating("a", [1]),
        decorating("b", [0, 1]),
      ]),
    ).result.current;
    const shown = (settings: UserSettingsDto) => {
      let drawn: readonly ReactNode[] = [];
      const decorations: RowDecorations = (props) => modules.rowDecorators({ ...props, settings });
      render(
        <RowDecorationsProvider decorations={decorations}>
          <List onLeading={(value) => (drawn = value)} />
        </RowDecorationsProvider>,
      );
      return () => drawn;
    };
    const both = { ...USER_SETTINGS_DEFAULTS, modules: { "a.on": true, "b.on": true } };
    let drawn = shown(both);
    await act(async () => undefined);
    expect(drawn()).toEqual(["b", "a", null]);
    cleanup();
    // Module a's setting off: it contributes nothing.
    drawn = shown({ ...both, modules: { "a.on": false, "b.on": true } });
    await act(async () => undefined);
    expect(drawn()).toEqual(["b", "b", null]);
  });

  it("draw nothing without a provider (no modules)", () => {
    let drawn: readonly ReactNode[] = [];
    render(<List onLeading={(value) => (drawn = value)} />);
    expect(drawn).toEqual([null, null, null]);
  });
});
