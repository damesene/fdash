// The packaged app's entry (inside app.asar, which holds nothing else): the app itself is outside
// the archive in `resources/core` (staged by `tooling/desktop/stage-desktop.mjs`), because the
// core forks its workers and plugin hosts from real files the Node permission model can grant
// (ADR-0006).
const { join } = require("node:path");
const { pathToFileURL } = require("node:url");

import(pathToFileURL(join(process.resourcesPath, "core", "apps", "desktop", "dist", "main", "main.js")).href);
