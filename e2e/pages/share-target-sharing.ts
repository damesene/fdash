import { expect, type Page } from "@playwright/test";
import { Pwa, type WebAppManifest } from "./pwa.ts";

/** The manifest's `share_target` as far as the tests read it. */
interface ShareTargetManifest extends WebAppManifest {
  readonly share_target?: {
    readonly action?: string;
    readonly method?: string;
    readonly enctype?: string;
    readonly params?: { readonly files?: readonly { readonly name: string }[] };
  };
}

/**
 * Files shared with fdash by another app (the share target module, brief 11.9): the manifest's
 * `share_target`, a share posted to it as another app does, and the folder picker that asks where
 * the files go (the picker itself is the `FolderPicker` page object).
 */
export class ShareTargetSharing {
  readonly #page: Page;
  readonly #pwa: Pwa;

  constructor(page: Page) {
    this.#page = page;
    this.#pwa = new Pwa(page);
  }

  /** The share target the manifest the page links to offers. */
  async manifestShareTarget(): Promise<ShareTargetManifest["share_target"]> {
    const manifest = await this.#pwa.manifest();
    return (manifest.body as ShareTargetManifest).share_target;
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

  /** Title of the folder picker that asks where `count` shared files go. */
  pickerTitle(count: number): string {
    return count === 1 ? "Upload 1 shared file to" : `Upload ${count} shared files to`;
  }
}
