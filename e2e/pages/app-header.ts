import { expect, type Locator, type Page } from "@playwright/test";
import { CommandMenus } from "./menus.ts";

/** The app menu's title: its `menu` is named after the app (owner decision 2026-12-21). */
const APP_MENU = "fdash";

/** What the window-region checks read (the e2e code has no DOM types). */
interface RegionElement {
  readonly ownerDocument: {
    readonly defaultView: {
      getComputedStyle(element: unknown): { getPropertyValue(name: string): string };
    } | null;
  };
}

/** The window region of an element: `drag`, `no-drag` or `none` (read in the page). */
function regionOf(element: RegionElement): string {
  const style = element.ownerDocument.defaultView?.getComputedStyle(element);
  return (
    style?.getPropertyValue("-webkit-app-region") ||
    style?.getPropertyValue("app-region") ||
    ""
  ).trim();
}

/** What `tokenPx` uses of the page (the e2e code has no DOM types). */
interface ProbeHost {
  readonly ownerDocument: {
    createElement(
      tag: "div",
    ): ProbeHost & { readonly style: { setProperty(name: string, value: string): void } };
    readonly defaultView: { getComputedStyle(element: unknown): { readonly width: string } } | null;
  };
  append(child: unknown): void;
  remove(): void;
}

/** A length token as the UI root computes it, in CSS pixels: the width of a probe set to it. */
function tokenPx(root: ProbeHost, token: string): number {
  const probe = root.ownerDocument.createElement("div");
  probe.style.setProperty("position", "absolute");
  probe.style.setProperty("width", `var(${token})`);
  root.append(probe);
  const width = Number.parseFloat(root.ownerDocument.defaultView?.getComputedStyle(probe).width ?? "");
  probe.remove();
  return width;
}

/**
 * The app's header (owner decision 2026-12-21): one row with the app menu at the logo ("fdash" and
 * a chevron; Upload and Settings) and the tabs, each panel's above its panel on a desktop. It is the
 * window's title bar under the Window Controls Overlay (ADR-0028): drag regions in its empty parts,
 * none on its controls, insets from `--fd-titlebar-*` tokens that are zero without the overlay.
 */
export class AppHeader {
  readonly #page: Page;
  readonly #menus: CommandMenus;
  readonly banner: Locator;

  constructor(page: Page) {
    this.#page = page;
    this.#menus = new CommandMenus(page);
    this.banner = page.getByRole("banner");
  }

  /** The logo button that opens the app menu. */
  get logo(): Locator {
    return this.banner.getByRole("button", { name: APP_MENU, exact: true });
  }

  /** The app menu (a popup at the logo with a mouse, a bottom sheet on a phone). */
  get menu(): Locator {
    return this.#menus.named(APP_MENU);
  }

  async openMenu(): Promise<void> {
    await this.logo.click();
    await expect(this.menu).toBeVisible();
    await expect(this.#logoBehindMenu).toHaveAttribute("aria-expanded", "true");
  }

  /** The logo while the menu is open: the menu is modal, so the page behind it is hidden from roles. */
  get #logoBehindMenu(): Locator {
    const hidden = { includeHidden: true };
    return this.#page
      .getByRole("banner", hidden)
      .getByRole("button", { name: APP_MENU, exact: true, ...hidden });
  }

  /**
   * The dot on the logo and on Settings while plugin changes wait for a restart (brief 11.11),
   * read as their descriptions: `null` when nothing waits.
   */
  async expectAttention(description: string | null): Promise<void> {
    if (description === null) {
      await expect(this.logo).not.toHaveAttribute("aria-description");
      return;
    }
    await expect(this.logo).toHaveAccessibleDescription(description);
    await this.openMenu();
    await expect(
      this.menu.getByRole("menuitem", { name: "Settings", exact: true }),
    ).toHaveAccessibleDescription(description);
    await this.closeMenu();
  }

  /** Runs `item` (Upload, Settings) from the app menu. */
  async choose(item: string): Promise<void> {
    await this.openMenu();
    await this.menu.getByRole("menuitem", { name: item, exact: true }).click();
    await expect(this.menu).toBeHidden();
  }

  async expectMenuItems(items: readonly string[]): Promise<void> {
    await this.#menus.expectItems(APP_MENU, items);
  }

  /** The menu opened as a popup right under the logo (a mouse). */
  async expectMenuUnderLogo(): Promise<void> {
    const [logo, menu] = await Promise.all([this.#logoBehindMenu.boundingBox(), this.menu.boundingBox()]);
    if (logo === null || menu === null) throw new Error("The logo or the app menu is not shown");
    expect(menu.y).toBeGreaterThanOrEqual(logo.y + logo.height - 1);
    expect(menu.y).toBeLessThan(logo.y + logo.height + 16);
    expect(Math.abs(menu.x - logo.x)).toBeLessThan(24);
  }

  /** The menu opened as a bottom sheet (a phone): it ends at the viewport's bottom. */
  async expectMenuAsSheet(): Promise<void> {
    const menu = await this.#page.getByRole("dialog", { name: APP_MENU }).boundingBox();
    const height = this.#page.viewportSize()?.height ?? 0;
    if (menu === null) throw new Error("The app menu's sheet is not shown");
    expect(Math.abs(menu.y + menu.height - height)).toBeLessThan(2);
  }

  async closeMenu(): Promise<void> {
    await this.#page.keyboard.press("Escape");
    await expect(this.menu).toBeHidden();
    await expect(this.logo).toHaveAttribute("aria-expanded", "false");
  }

  /** Puts keyboard focus on the logo (where Tab enters the header's tab strips from). */
  async focusLogo(): Promise<void> {
    await this.logo.focus();
  }

  async expectLogoFocused(): Promise<void> {
    await expect(this.logo).toBeFocused();
  }

  /**
   * The header is one row holding the logo and every tab strip: their vertical centres agree, and
   * it is no taller than `maxHeight`; no Upload or Settings button and no message in it.
   */
  async expectOneRow(strips: readonly Locator[], maxHeight: number): Promise<void> {
    const header = await this.banner.boundingBox();
    if (header === null) throw new Error("The header is not shown");
    expect(header.height, "header height").toBeLessThanOrEqual(maxHeight);
    const centres: number[] = [];
    for (const part of [this.logo, ...strips]) {
      const box = await part.boundingBox();
      if (box === null) throw new Error("A part of the header is not shown");
      expect(box.y, "inside the header").toBeGreaterThanOrEqual(header.y - 0.5);
      expect(box.y + box.height, "inside the header").toBeLessThanOrEqual(header.y + header.height + 0.5);
      centres.push(box.y + box.height / 2);
    }
    expect(Math.max(...centres) - Math.min(...centres), "logo and tabs on one line").toBeLessThanOrEqual(3);
    await expect(this.banner.getByRole("button", { name: /^(Upload|Settings)$/ })).toHaveCount(0);
    await expect(this.banner.getByRole("status")).toHaveCount(0);
  }

  /** The offset of each panel's tabs from its panel's left edge, left and right, in CSS pixels. */
  async tabOffsets(): Promise<{ readonly left: number; readonly right: number }> {
    const offset = async (side: "Left" | "Right") => {
      const strip = await this.#page
        .getByTestId("tab-strip-scroller")
        .filter({ has: this.#page.getByRole("tablist", { name: `${side} panel tabs` }) })
        .boundingBox();
      const panel = await this.#page.getByRole("region", { name: `${side} panel` }).boundingBox();
      if (strip === null || panel === null) throw new Error(`The ${side} panel or its tabs are not shown`);
      // The tabs sit right above their panel.
      expect(strip.x, `${side} tabs over their panel`).toBeGreaterThanOrEqual(panel.x);
      expect(strip.x, `${side} tabs over their panel`).toBeLessThan(panel.x + panel.width);
      return strip.x - panel.x;
    };
    return { left: await offset("Left"), right: await offset("Right") };
  }

  /** The left panel's tabs start after the app menu, the right panel's at their panel's left edge. */
  async expectTabStarts(): Promise<void> {
    const { left, right } = await this.tabOffsets();
    expect(left, "the left tabs start after the app menu").toBeGreaterThan(40);
    expect(Math.abs(right), `the right tabs start ${right} px from their panel's edge`).toBeLessThanOrEqual(
      0.5,
    );
  }

  /**
   * Under the overlay (the desktop app) the header ends in an empty part that no strip can fill and
   * that drags the window: at least as wide as the title bar area is high, before the OS buttons.
   */
  async expectRoomToDrag(): Promise<void> {
    const root = this.#page.getByTestId("ui-root");
    const [height, end] = [
      await root.evaluate(tokenPx, "--fd-header-height"),
      await root.evaluate(tokenPx, "--fd-titlebar-end"),
    ];
    expect(height, "the height of the title bar area").toBeGreaterThan(0);
    expect(end, "free room at the header's end").toBeGreaterThanOrEqual(height);
    expect(await this.banner.evaluate(regionOf)).toBe("drag");
  }

  /**
   * Without the Window Controls Overlay the title bar tokens fall back: no insets, the header as
   * tall as its content (`auto`).
   */
  async expectTitleBarFallbacks(): Promise<void> {
    const root = this.#page.getByTestId("ui-root");
    const px = (token: string) => root.evaluate(tokenPx, token);
    expect(await px("--fd-titlebar-start")).toBe(0);
    expect(await px("--fd-titlebar-end")).toBe(0);
    expect(await px("--fd-titlebar-top")).toBe(0);
    expect(await px("--fd-header-min-height")).toBe(0);
    expect(await px("--fd-app-menu-width")).toBeGreaterThan(40);
    const top = await this.banner.evaluate(
      (element: RegionElement) =>
        element.ownerDocument.defaultView?.getComputedStyle(element).getPropertyValue("padding-top") ?? "",
    );
    expect(top, "no top inset").toBe("0px");
  }

  /**
   * Under the overlay (the desktop app) the header ends one line, 1 px, below the title bar area:
   * the box of the OS buttons fills the area and must not cover the header's bottom line.
   */
  async expectLineBelowWindowButtons(): Promise<void> {
    const root = this.#page.getByTestId("ui-root");
    const [area, line] = [
      await root.evaluate(tokenPx, "--fd-header-height"),
      await root.evaluate(tokenPx, "--fd-header-line-width"),
    ];
    expect(area, "the height of the title bar area").toBeGreaterThan(0);
    expect(line).toBe(1);
    const header = await this.banner.boundingBox();
    expect(header?.height).toBeCloseTo(area + line, 1);
  }

  /**
   * The header is a window drag region; the logo, every tab and button and the tab strips' scroll
   * areas are not, so they stay clickable and scrollable in a title bar.
   */
  async expectWindowRegions(): Promise<void> {
    expect(await this.banner.evaluate(regionOf)).toBe("drag");
    const controls = [
      this.logo,
      ...(await this.banner.getByRole("tab").all()),
      ...(await this.banner.getByRole("button").all()),
      // The strips' scroll areas.
      ...(await this.banner.getByTestId("tab-strip-scroller").all()),
    ];
    expect(controls.length).toBeGreaterThan(3);
    for (const control of controls) expect(await control.evaluate(regionOf)).toBe("no-drag");
  }
}
