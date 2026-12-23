import type { UserConfig } from "vite";

/** The folder of the SDK's page files, Vite's `publicDir` of a plugin page. */
export declare const SDK_PAGE_DIR: string;

/** The SDK's page files a built page has next to its `index.html`. */
export declare const SDK_PAGE_FILES: readonly string[];

/** The page's notice file: the licences of the dependencies bundled into it, next to `index.html`. */
export declare const PAGE_LICENSE_FILE: string;

/**
 * The Vite configuration of a plugin page (ADR-0035): `root: "ui"`, `base: "./"`, `publicDir` the
 * SDK's page files, a build into `../dist/ui` for ES2024 without module preload, with
 * `THIRD-PARTY-LICENSES.md` listing the bundled dependencies' licences; `extra` is merged
 * in with Vite's `mergeConfig` (a source condition, asset rules).
 */
export declare function pageViteConfig(extra?: UserConfig): UserConfig;
