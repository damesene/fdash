/**
 * What every staged runtime tree must hold before it ships (the Docker image's `/app`, the desktop
 * app's `resources/core`; `tooling/docker/stage-runtime.mjs` and `tooling/desktop/stage-desktop.mjs`
 * run `cli.ts check-stage` on it): the licence texts (ADR-0030, M6-3) and a web bundle whose build
 * id is the core's version, so the app never offers a reload that cannot help (M6-1).
 */

/** Reads a file of the tree by its path relative to the tree's root; `undefined` when missing. */
export type TreeReader = (path: string) => Promise<string | undefined>;

/** The web bundle's build id file (`apps/web/vite.config.ts`, `BUILD_ID_FILE`). */
export const WEB_BUILD_ID_FILE = "apps/web/dist/build.json";

/** A file that must exist, with a text it must contain (a licence's title or a package name). */
interface RequiredText {
  readonly path: string;
  readonly contains: string;
}

export const REQUIRED_TEXTS: readonly RequiredText[] = [
  { path: "LICENSE", contains: "GNU AFFERO GENERAL PUBLIC LICENSE" },
  { path: "THIRD-PARTY-NOTICES.md", contains: "Third-party notices" },
  // The npm packages bundled into the entry points (`bundled-licences.ts`): zod is in every one, the
  // bindings generator is copied for the plugin host.
  { path: "THIRD-PARTY-LICENSES.md", contains: "## zod - " },
  { path: "THIRD-PARTY-LICENSES.md", contains: "## @bytecodealliance/jco-transpile - " },
  // The web bundle's dependencies (Vite's `build.license`) and the one that ships no text.
  { path: "apps/web/dist/THIRD-PARTY-LICENSES.md", contains: "## react - " },
  { path: "apps/web/dist/licenses/thumbhash/LICENSE", contains: "Evan Wallace" },
  { path: "plugins/image-viewer/dist/ui/licenses/thumbhash/LICENSE", contains: "Evan Wallace" },
  // The renditions plugin: wasm-vips with its LGPL-3.0 parts, the Squoosh codecs, the helpers.
  // The LGPL source offer is a link to the upstream release of the shipped wasm-vips version (owner
  // 2026-12-23): bumping wasm-vips without updating the notice fails here.
  {
    path: "plugins/renditions/THIRD-PARTY-NOTICES.md",
    contains: "https://github.com/kleisauke/wasm-vips/releases/tag/v0.0.20",
  },
  { path: "plugins/renditions/dist/licenses/wasm-vips/LICENSE", contains: "MIT" },
  { path: "plugins/renditions/dist/licenses/wasm-vips/THIRD-PARTY-NOTICES.md", contains: "libvips" },
  {
    path: "plugins/renditions/dist/licenses/wasm-vips/LGPL-3.0.txt",
    contains: "GNU LESSER GENERAL PUBLIC LICENSE",
  },
  { path: "plugins/renditions/dist/licenses/wasm-vips/GPL-3.0.txt", contains: "GNU GENERAL PUBLIC LICENSE" },
  { path: "plugins/renditions/dist/licenses/wasm-feature-detect/LICENSE", contains: "Apache License" },
  { path: "plugins/renditions/dist/licenses/thumbhash/LICENSE", contains: "Evan Wallace" },
  // The plugins in Rust: the texts of their crates (tooling/rust-plugins/licence-texts.mjs).
  { path: "plugins/checksum/dist/licenses/rust-crates.md", contains: "- sha2 " },
  // The core: the texts of its crates and of Rust's own library.
  { path: "THIRD-PARTY-LICENSES-RUST.md", contains: "- tokio " },
  { path: "THIRD-PARTY-LICENSES-RUST.md", contains: "- rusqlite " },
  { path: "licenses/rust-standard-library.html", contains: "Copyright" },
];

/**
 * The problems of a staged tree, empty when it may ship. `coreVersion` is the build id the core
 * reports: `FDASH_VERSION` of the image build, the root `package.json` version in the desktop app.
 */
export async function stagedTreeProblems(read: TreeReader, coreVersion: string): Promise<readonly string[]> {
  const problems: string[] = [];
  for (const { path, contains } of REQUIRED_TEXTS) {
    const text = await read(path);
    if (text === undefined) problems.push(`${path} is missing`);
    else if (!text.includes(contains)) problems.push(`${path} does not contain "${contains}"`);
  }
  const build = webBuildId(await read(WEB_BUILD_ID_FILE));
  if (build === undefined) problems.push(`${WEB_BUILD_ID_FILE} is missing or has no build id`);
  else if (build !== coreVersion) {
    problems.push(
      `the web bundle was built as "${build}" but the core reports "${coreVersion}": every start would offer a reload; build with VITE_FDASH_BUILD=${coreVersion}`,
    );
  }
  return problems;
}

/** The build id of `build.json`'s text. */
export function webBuildId(text: string | undefined): string | undefined {
  if (text === undefined) return undefined;
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== "object" || parsed === null || !("build" in parsed)) return undefined;
    return typeof parsed.build === "string" && parsed.build !== "" ? parsed.build : undefined;
  } catch {
    return undefined;
  }
}
