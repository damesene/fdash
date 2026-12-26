import { expect, type Page, type Route, type WebSocketRoute } from "@playwright/test";

/** Control over the live event connection of a page (see `FdashApp.interceptLiveEvents`). */
export interface LiveEvents {
  readonly hold: () => void;
  readonly drop: () => Promise<void>;
  readonly restore: () => void;
  readonly expectReconnectAttempt: () => Promise<void>;
}

/** Requests to the core held by a test (see `FdashApp.holdRequests`). */
export interface HeldRequests {
  /** Waits until the page sent at least one request that is now held. */
  readonly expectHeld: () => Promise<void>;
  /** Stops holding: held requests go on to the core (one the page gave up on is dropped). */
  readonly release: () => Promise<void>;
}

/**
 * The page's traffic with the core, routed through the test: the live event connection held or
 * dropped, requests held or failed, responses that report a newer server build.
 */
export class CoreTraffic {
  readonly #page: Page;

  constructor(page: Page) {
    this.#page = page;
  }

  /**
   * Routes the live event WebSocket through the test (call before {@link open}). `hold` stops
   * passing the core's events to the page (the page misses them, the connection stays up);
   * `drop` closes the page's connection and refuses new ones until `restore`;
   * `expectReconnectAttempt` waits until the page tried to connect again meanwhile.
   */
  async interceptLiveEvents(): Promise<LiveEvents> {
    let held = false;
    let dropped = false;
    let refused = 0;
    const open = new Set<WebSocketRoute>();
    await this.#page.routeWebSocket(/\/api\/v1\/events$/, (socket) => {
      if (dropped) {
        refused += 1;
        void socket.close({ code: 1011, reason: "dropped by test" });
        return;
      }
      open.add(socket);
      const server = socket.connectToServer();
      socket.onMessage((message) => server.send(message));
      server.onMessage((message) => {
        if (!held) socket.send(message);
      });
      socket.onClose(() => {
        open.delete(socket);
        void server.close();
      });
      server.onClose(() => {
        open.delete(socket);
        void socket.close();
      });
    });
    return {
      hold: () => {
        held = true;
      },
      drop: async () => {
        dropped = true;
        refused = 0;
        for (const socket of [...open]) await socket.close({ code: 1011, reason: "dropped by test" });
      },
      restore: () => {
        dropped = false;
      },
      expectReconnectAttempt: async () => {
        await expect.poll(() => refused, { timeout: 10_000 }).toBeGreaterThan(0);
      },
    };
  }

  /**
   * Lets a test cut the connection with the core, that of the browser's other windows too (call before {@link open}): `lose` ends
   * the live event connections and fails every request until `restore`.
   */
  async interceptEverything(): Promise<{ readonly lose: () => Promise<void>; readonly restore: () => void }> {
    const context = this.#page.context();
    const open = new Set<WebSocketRoute>();
    let isLost = false;
    await context.route("**/api/v1/**", (route) => (isLost ? route.abort() : route.fallback()));
    await context.routeWebSocket(/\/api\/v1\/events$/, (socket) => {
      if (isLost) {
        void socket.close({ code: 1011, reason: "dropped by test" });
        return;
      }
      open.add(socket);
      const server = socket.connectToServer();
      socket.onMessage((message) => server.send(message));
      server.onMessage((message) => socket.send(message));
      socket.onClose(() => {
        open.delete(socket);
        void server.close();
      });
      server.onClose(() => {
        open.delete(socket);
        void socket.close({ code: 1011, reason: "closed by the core" });
      });
    });
    return {
      lose: async () => {
        isLost = true;
        for (const socket of [...open]) await socket.close({ code: 1011, reason: "dropped by test" });
      },
      restore: () => {
        isLost = false;
      },
    };
  }

  /**
   * Holds the page's requests to the core API path `path` (for example `/plans/transfer`): they
   * get no answer, like a stuck proxy or a hung mount, until `release`.
   */
  async holdRequests(path: string): Promise<HeldRequests> {
    const held: Route[] = [];
    const matches = (url: URL) => url.pathname === `/api/v1${path}`;
    const hold = (route: Route) => {
      held.push(route);
    };
    await this.#page.route(matches, hold);
    return {
      expectHeld: async () => {
        await expect.poll(() => held.length).toBeGreaterThan(0);
      },
      release: async () => {
        await this.#page.unroute(matches, hold);
        // A request the page aborted meanwhile cannot go on any more.
        for (const route of held.splice(0)) await route.continue().catch(() => undefined);
      },
    };
  }

  /**
   * Answers the page's requests to the core API path `path` with an fdash error `code` whose
   * server text the page must never show (call before {@link open}).
   */
  async failRequests(path: string, code: string): Promise<void> {
    await this.#page.route(
      (url) => url.pathname === `/api/v1${path}`,
      (route) =>
        route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({ error: { code, message: "Server text that is never shown" } }),
        }),
    );
  }

  /**
   * Makes every core response report a newer server build than the page's, so the page offers a
   * reload (call before {@link open}).
   */
  async reportNewerServerBuild(): Promise<void> {
    await this.#page.route(
      (url) => url.pathname.startsWith("/api/v1/"),
      async (route) => {
        const response = await route.fetch();
        await route.fulfill({ response, headers: { ...response.headers(), "x-fdash-build": "newer-build" } });
      },
    );
  }

  /** Every request of the page takes `latencyMs` longer from now on, as over a slow network. */
  async slowDown(latencyMs: number): Promise<void> {
    const session = await this.#page.context().newCDPSession(this.#page);
    await session.send("Network.enable");
    await session.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: latencyMs,
      downloadThroughput: -1,
      uploadThroughput: -1,
    });
  }

  /**
   * Slows the page's uploads to about `bytesPerSecond` (Chromium's network throttling), so a test
   * can act while a file is on its way; `restore` lifts it.
   */
  async throttleUploads(bytesPerSecond: number): Promise<{ readonly restore: () => Promise<void> }> {
    const session = await this.#page.context().newCDPSession(this.#page);
    await session.send("Network.enable");
    await session.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: 0,
      downloadThroughput: -1,
      uploadThroughput: bytesPerSecond,
    });
    return {
      restore: async () => {
        await session.send("Network.emulateNetworkConditions", {
          offline: false,
          latency: 0,
          downloadThroughput: -1,
          uploadThroughput: -1,
        });
        await session.detach();
      },
    };
  }

  /**
   * Fails the reads of file content by capability URL (`/fs/cap`, what viewer pages fetch) as a
   * dropped connection would, until `restore` (m6-plan item 16).
   */
  async dropContentReads(): Promise<{ readonly restore: () => Promise<void> }> {
    const matches = (url: URL) => url.pathname === "/api/v1/fs/cap";
    const drop = (route: Route) => route.abort("connectionreset");
    await this.#page.route(matches, drop);
    return { restore: () => this.#page.unroute(matches, drop) };
  }

  /**
   * Fails the changes (`PATCH`) sent to the core API path `path` as a lost connection would, until `restore`; reading
   * works on.
   */
  async dropChanges(path: string): Promise<{ readonly restore: () => Promise<void> }> {
    const matches = (url: URL) => url.pathname === `/api/v1${path}`;
    const drop = (route: Route) =>
      route.request().method() === "PATCH" ? route.abort("connectionreset") : route.continue();
    await this.#page.route(matches, drop);
    return { restore: () => this.#page.unroute(matches, drop) };
  }

  /**
   * The first content read (`/fs/cap`) from now on is answered 403, as the core answers a content
   * URL that has expired or that a restarted server no longer knows (with CORS, so a viewer page
   * sees the status); later reads go through. `expired()` says whether it happened.
   */
  async expireContentUrlOnce(): Promise<{ readonly expired: () => boolean }> {
    let expired = false;
    await this.#page.route(
      (url) => url.pathname === "/api/v1/fs/cap",
      async (route) => {
        if (expired || route.request().method() === "OPTIONS") {
          await route.continue();
          return;
        }
        expired = true;
        await route.fulfill({
          status: 403,
          headers: { "access-control-allow-origin": "*" },
          contentType: "application/json",
          body: JSON.stringify({ code: "PERMISSION_DENIED", message: "This link has expired." }),
        });
      },
    );
    return { expired: () => expired };
  }

  /**
   * The core tells volume names (root id to name) for its roots, as that of the desktop app does for drives
   * (call before {@link open}).
   */
  async nameVolumes(names: Readonly<Record<string, string>>): Promise<void> {
    await this.#page.route(
      (url) => url.pathname === "/api/v1/roots",
      async (route) => {
        const response = await route.fetch();
        const body = (await response.json()) as { roots: { path: { rootId: string } }[] };
        const roots = body.roots.map((root) => {
          const volumeName = names[root.path.rootId];
          return volumeName === undefined ? root : { ...root, volumeName };
        });
        await route.fulfill({ response, json: { ...body, roots } });
      },
    );
  }

  /** Counts the page's requests to the core API path `path` from now on (call `count()` to read). */
  async countRequests(path: string): Promise<{ readonly count: () => number }> {
    let count = 0;
    await this.#page.route(
      (url) => url.pathname === `/api/v1${path}`,
      async (route) => {
        count += 1;
        await route.continue();
      },
    );
    return { count: () => count };
  }
}
