import { type BrowserContext, expect, type Locator, type Page } from "@playwright/test";

/** A web app manifest as far as the tests read it. */
export interface WebAppManifest {
  readonly name?: string;
  readonly start_url?: string;
  readonly scope?: string;
  readonly display?: string;
  readonly icons?: readonly { readonly src: string; readonly sizes?: string; readonly type?: string }[];
  readonly share_target?: {
    readonly action?: string;
    readonly method?: string;
    readonly enctype?: string;
    readonly params?: { readonly files?: readonly { readonly name: string }[] };
  };
}

/** Title of the page the test serves as "the next build" (see {@link Pwa.serveNewBuild}). */
const NEW_BUILD_TITLE = "fdash (new build)";

/**
 * The installable app (brief 11.9): its manifest, its service worker, the network as the worker
 * sees it, and files shared with fdash by another app (the manifest's `share_target`).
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

  async expectNewBuild(): Promise<void> {
    await expect(this.#page).toHaveTitle(NEW_BUILD_TITLE);
  }

  async expectFirstBuild(): Promise<void> {
    await expect(this.#page).toHaveTitle("fdash");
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

  /**
   * Shares files with fdash as another app does (a multipart POST to the share target) and opens
   * the page the service worker sends the browser to.
   */
  async shareFiles(files: readonly { readonly name: string; readonly content: string }[]): Promise<void> {
    const landing = await this.#page.evaluate(async (shared) => {
      const form = new FormData();
      for (const file of shared)
        form.append("files", new File([file.content], file.name, { type: "text/plain" }));
      const response = await fetch("/share-target", { method: "POST", body: form });
      return response.url;
    }, files);
    expect(new URL(landing).searchParams.get("share")).toMatch(/\S/);
    await this.#page.goto(landing);
  }

  /** The action of the notice saying shared files wait for a folder. */
  get uploadSharedHere(): Locator {
    return this.#page.getByRole("button", { name: "Upload here…" });
  }

  get shareDialog(): Locator {
    return this.#page.getByRole("dialog", { name: "Upload shared files" });
  }

  /** The files the dialog lists as shared. */
  get sharedFiles(): Locator {
    return this.shareDialog.getByRole("list", { name: "Shared files" }).getByRole("listitem");
  }

  async confirmShareUpload(): Promise<void> {
    await this.shareDialog.getByRole("button", { name: "Upload", exact: true }).click();
  }
}
