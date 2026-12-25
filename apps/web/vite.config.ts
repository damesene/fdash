import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { build, defaultServerConditions, defineConfig, type Plugin, runnerImport } from "vite";
import type { GeneratedWebManifest, generateWebManifest } from "./src/infrastructure/web-manifest.ts";

/** The service worker's source, relative to the web app's root. */
const SERVICE_WORKER_ENTRY = "src/infrastructure/service-worker/service-worker.ts";
/** The manifest's generator, run when the app is built (and by the dev server). */
const WEB_MANIFEST_ENTRY = "/src/infrastructure/web-manifest.ts";
/** Where the manifest is served (`index.html` links it). */
const WEB_MANIFEST_FILE = "manifest.webmanifest";
/** Workspace packages export their TypeScript sources under this condition. */
const SOURCE_CONDITION = "@fdash-app/source";
const WORKSPACE_PACKAGES = /^@fdash-app\//;
/**
 * The build id file: `{"build": "<VITE_FDASH_BUILD or dev>"}`, the id this bundle reports to the
 * server. Release staging compares it with the core's version (tooling/release `check-stage`), so a
 * desktop app or an image never ships a bundle that offers a reload on every start (M6-1).
 */
const BUILD_ID_FILE = "build.json";
/** The licences of every bundled dependency (Vite's `build.license`, sorted, so deterministic). */
const LICENSE_FILE = "THIRD-PARTY-LICENSES.md";
/** The page of a window with one tab (ADR-0038). */
const WINDOW_PAGE = "window.html";
/** Build outputs the service worker does not precache: the pages themselves and files nobody fetches offline. */
const NOT_PRECACHED = new Set(["index.html", WINDOW_PAGE, BUILD_ID_FILE, LICENSE_FILE]);

/**
 * Runs the manifest's generator (`src/infrastructure/web-manifest.ts`) on the sources, so it
 * reads the web-core module registry as it is now: the manifest offers what the enabled modules
 * add (the share target's `share_target`, OQ-9), and nothing of a module switched off.
 */
async function loadWebManifest(root: string): Promise<GeneratedWebManifest> {
  const { module } = await runnerImport<{ generateWebManifest: typeof generateWebManifest }>(
    WEB_MANIFEST_ENTRY,
    {
      configFile: false,
      root,
      logLevel: "warn",
      // The workspace packages are run from their sources too, never from a stale build.
      environments: {
        inline: {
          resolve: {
            conditions: [SOURCE_CONDITION, ...defaultServerConditions],
            externalConditions: [SOURCE_CONDITION],
            noExternal: WORKSPACE_PACKAGES,
          },
        },
      },
    },
  );
  return module.generateWebManifest();
}

/**
 * Generates the web app manifest (brief 11.9) at `/manifest.webmanifest`: written into the build
 * and served by the dev server. `manifest()` gives the same result to the service worker's build.
 */
function webManifest(): Plugin & { readonly manifest: () => Promise<GeneratedWebManifest> } {
  let root = "";
  let generated: Promise<GeneratedWebManifest> | undefined;
  const manifest = () => {
    generated ??= loadWebManifest(root);
    return generated;
  };
  return {
    name: "fdash-web-manifest",
    manifest,
    configResolved(config) {
      root = config.root;
    },
    async generateBundle() {
      this.emitFile({ type: "asset", fileName: WEB_MANIFEST_FILE, source: (await manifest()).text });
    },
    configureServer(server) {
      server.middlewares.use(`/${WEB_MANIFEST_FILE}`, (_request, response, next) => {
        // A fresh one per request: the dev server follows changes of the registry.
        loadWebManifest(root).then((fresh) => {
          response.setHeader("content-type", "application/manifest+json");
          response.end(fresh.text);
        }, next);
      });
    },
  };
}

/**
 * Builds the service worker (brief 11.9) after the app: one self-contained classic script at
 * `/sw.js`, so it shares no chunk with the app and runs in every browser. It gets the list of this
 * build's files to precache; that list also makes `sw.js` differ for every build, which is how the
 * browser notices a new version of the worker. (Files of `public/` are precached by the worker
 * itself from the manifest, so this file needs no Node built-ins.) It also gets the manifest's
 * share route, so it receives shared files only when the manifest offers a share target.
 */
function serviceWorker(manifest: () => Promise<GeneratedWebManifest>): Plugin {
  let root = "";
  let outDir = "";
  let files: string[] = [];
  return {
    name: "fdash-service-worker",
    apply: "build",
    configResolved(config) {
      root = config.root;
      outDir = config.build.outDir;
    },
    writeBundle(_options, bundle) {
      files = Object.keys(bundle)
        .filter((name) => !name.endsWith(".map") && !NOT_PRECACHED.has(name))
        .map((name) => `/${name}`)
        .sort();
    },
    async closeBundle() {
      await build({
        configFile: false,
        root,
        logLevel: "warn",
        resolve: { conditions: ["@fdash-app/source"] },
        define: {
          __FDASH_PRECACHE__: JSON.stringify(files),
          __FDASH_SHARE_TARGET__: JSON.stringify((await manifest()).shareTarget),
        },
        build: {
          outDir,
          emptyOutDir: false,
          copyPublicDir: false,
          sourcemap: false,
          lib: {
            entry: SERVICE_WORKER_ENTRY,
            formats: ["iife"],
            name: "fdashServiceWorker",
            fileName: () => "sw.js",
          },
        },
      });
    },
  };
}

/** Writes `build.json` with the build id the bundle was made with (`BUILD_ID_FILE`). */
function buildId(): Plugin {
  let id = "dev";
  return {
    name: "fdash-build-id",
    apply: "build",
    configResolved(config) {
      const value: unknown = config.env.VITE_FDASH_BUILD;
      if (typeof value === "string" && value !== "") id = value;
    },
    generateBundle() {
      this.emitFile({ type: "asset", fileName: BUILD_ID_FILE, source: `${JSON.stringify({ build: id })}\n` });
    },
  };
}

/**
 * Lets the browser paint a page of the build only once its entry ran, which gives the page its theme
 * (`src/infrastructure/start-theme.ts`); before that there is nothing to see but an empty page in the
 * system's theme. Added here, as Vite writes the tag of the built entry itself.
 */
function themeBeforePaint(): Plugin {
  return {
    name: "fdash-theme-before-paint",
    apply: "build",
    transformIndexHtml: {
      order: "post",
      handler: (html) => html.replace('<script type="module"', '<script type="module" blocking="render"'),
    },
  };
}

/**
 * The dev server's Content-Security-Policy, in development only: the production policy
 * (`rust/crates/core-api/src/streams/security_headers.rs`, `APP_CSP`) relaxed by what Vite's dev
 * mode needs: the inline React Refresh preamble (`script-src 'unsafe-inline'`) and the hot reload
 * socket. Answers proxied from the server keep the server's own policies. The built app never
 * gets this policy; the e2e suite runs the build under the production one.
 */
const DEV_CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "connect-src 'self' ws: wss:",
  "frame-src 'self'",
  "worker-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const manifest = webManifest();

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    manifest,
    serviceWorker(manifest.manifest),
    buildId(),
    themeBeforePaint(),
  ],
  resolve: { conditions: ["@fdash-app/source"] },
  server: {
    host: "127.0.0.1",
    headers: { "content-security-policy": DEV_CSP },
    proxy: { "/api": { target: "http://127.0.0.1:8080", ws: true } },
  },
  build: {
    outDir: "dist",
    sourcemap: true,
    license: { fileName: LICENSE_FILE },
    rolldownOptions: { input: ["index.html", WINDOW_PAGE] },
  },
});
