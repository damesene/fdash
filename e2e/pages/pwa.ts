import { type BrowserContext, expect, type Page } from "@playwright/test";

/** A web app manifest as far as the tests read it. */
export interface WebAppManifest {
  readonly name?: string;
  readonly start_url?: string;
  readonly scope?: string;
  readonly display?: string;
  /** Tried before `display`: the Window Controls Overlay on a desktop (ADR-0028). */
  readonly display_override?: readonly string[];
  readonly icons?: readonly { readonly src: string; readonly sizes?: string; readonly type?: string }[];
}

/** Title of the page the test serves as "the next build" (see {@link Pwa.serveNewBuild}). */
const NEW_BUILD_TITLE = "fdash (new build)";

/**
 * The installable app (brief 11.9): its manifest, its service worker and the network as the worker
 * sees it.
 */
export class Pwa {
  readonly #page: Page;
  readonly #context: BrowserContext;

  constructor(page: Page) {
    this.#page = page;
    this.#context = page.context();
  }

  /** The manifest the page links to (`<link rel="manifest">` has no role, so it is read directly). */
  async manifest(): Promise<{
    readonly url: string;
    readonly contentType: string;
    readonly body: WebAppManifest;
  }> {
    const href = await this.#page.evaluate(`document.querySelector('link[rel="manifest"]')?.href ?? null`);
    if (typeof href !== "string") throw new Error("The page links no manifest");
    const response = await this.#page.request.get(href);
    expect(response.status()).toBe(200);
    return {
      url: new URL(href).pathname,
      contentType: response.headers()["content-type"] ?? "",
      body: (await response.json()) as WebAppManifest,
    };
  }

  /** Fetches one file of the app (an icon, for example) and returns its status and content type. */
  async fetchFile(path: string): Promise<{ readonly status: number; readonly contentType: string }> {
    const response = await this.#page.request.get(path);
    return { status: response.status(), contentType: response.headers()["content-type"] ?? "" };
  }

  /** Waits until the service worker is activated and controls the page. */
  async expectWorkerControlsPage(): Promise<void> {
    await expect
      .poll(() => this.#page.evaluate("navigator.serviceWorker.ready.then((r) => r.active?.state ?? null)"), {
        timeout: 15_000,
      })
      .toBe("activated");
    await expect
      .poll(() => this.#page.evaluate("navigator.serviceWorker.controller?.scriptURL ?? null"), {
        timeout: 15_000,
      })
      .toMatch(/\/sw\.js$/);
  }

  /**
   * From now on the server answers page loads with the page of a newer build (the real page with
   * another title), as after a deployment. Routed on the browser context, so requests the service
   * worker makes are answered too.
   */
  async serveNewBuild(): Promise<void> {
    await this.#context.route(
      // The app's own pages: `/` and the folder addresses it moves to (brief 11.12).
      (url) => url.pathname === "/",
      async (route) => {
        if (route.request().method() !== "GET") return route.fallback();
        const response = await route.fetch();
        const body = (await response.text()).replace(
          "<title>fdash</title>",
          `<title>${NEW_BUILD_TITLE}</title>`,
        );
        return route.fulfill({ response, body });
      },
    );
  }

  /** The page's own title comes last; the folder shown comes before it ("Roots - fdash"). */
  async expectNewBuild(): Promise<void> {
    await expect.poll(() => this.#appTitle()).toBe(NEW_BUILD_TITLE);
  }

  async expectFirstBuild(): Promise<void> {
    await expect.poll(() => this.#appTitle()).toBe("fdash");
  }

  /** The page's own title: what follows the folder's name, if one is shown. */
  async #appTitle(): Promise<string> {
    const title = await this.#page.title();
    const at = title.indexOf(" - ");
    return at < 0 ? title : title.slice(at + 3);
  }

  /** Reloads the page; reports whether the service worker answered the page load. */
  async reload(): Promise<{ readonly fromServiceWorker: boolean }> {
    const response = await this.#page.reload();
    return { fromServiceWorker: response?.fromServiceWorker() ?? false };
  }

  /** Cuts the browser off the network (the page and its service worker), or reconnects it. */
  async setOffline(offline: boolean): Promise<void> {
    await this.#context.setOffline(offline);
  }
}
