import { expect, type Page } from "@playwright/test";

/** What a test reads of one Content-Security-Policy violation. */
export interface CspViolation {
  /** The page or frame that reported it. */
  readonly documentUri: string;
  readonly directive: string;
  /** What was blocked: a URL, `inline`, `eval`. */
  readonly blocked: string;
  /** Where the offending code is, when the browser names it. */
  readonly source: string;
}

/** Marker of the console line the watcher writes for each violation, in every frame. */
const MARKER = "fdash-csp-violation ";

/**
 * Content-Security-Policy violations the browser reports (brief 12, m6-plan item 9). The watcher
 * listens to `securitypolicyviolation` in the page and in every frame (plugin pages included) from
 * the first script on, and reports each one on the console, where the test collects them.
 */
export class CspViolations {
  readonly #page: Page;
  readonly #seen: CspViolation[] = [];

  private constructor(page: Page) {
    this.#page = page;
  }

  /** Starts collecting the violations of `page`; call before the page loads. */
  static async watch(page: Page): Promise<CspViolations> {
    const watcher = new CspViolations(page);
    page.on("console", (message) => {
      const text = message.text();
      if (text.startsWith(MARKER)) watcher.#seen.push(JSON.parse(text.slice(MARKER.length)) as CspViolation);
    });
    await page.addInitScript(`
      document.addEventListener("securitypolicyviolation", (event) => {
        console.log(${JSON.stringify(MARKER)} + JSON.stringify({
          documentUri: event.documentURI,
          directive: event.effectiveDirective,
          blocked: event.blockedURI,
          source: event.sourceFile + ":" + event.lineNumber,
        }));
      });
    `);
    return watcher;
  }

  /** The violations reported so far. */
  get seen(): readonly CspViolation[] {
    return this.#seen;
  }

  /**
   * No violation was reported. A round trip to the page first: its console lines of earlier
   * events arrive before the answer.
   */
  async expectNone(): Promise<void> {
    if (!this.#page.isClosed()) await this.#page.evaluate("0").catch(() => undefined);
    expect(this.#seen, "Content-Security-Policy violations").toEqual([]);
  }

  /** Drops the violations seen so far (after a test provoked them on purpose). */
  forget(): void {
    this.#seen.length = 0;
  }

  /** At least one violation of `directive` was reported (the watcher's own check). */
  async expectReported(directive: string): Promise<void> {
    await expect.poll(() => this.#seen.map((violation) => violation.directive)).toContain(directive);
  }

  /** Tries to run an inline script in the app's page, as an injected `<script>` element would. */
  async tryInlineScript(): Promise<boolean> {
    return this.#page.evaluate(`(() => {
      window.__fdashInlineRan = false;
      const script = document.createElement("script");
      script.textContent = "window.__fdashInlineRan = true";
      document.head.append(script);
      script.remove();
      return window.__fdashInlineRan;
    })()`);
  }

  /** The policy the app's page was served with. */
  async appPolicy(): Promise<string> {
    const response = await this.#page.request.get("/", { headers: { accept: "text/html" } });
    return response.headers()["content-security-policy"] ?? "";
  }
}
