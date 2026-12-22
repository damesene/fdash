import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { RecordingLogger } from "@fdash-app/application/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createTempDir, type TempDir } from "../test-support/temp-dir.ts";
import { FsPluginDiscovery } from "./fs-plugin-discovery.ts";

const manifest = (id: string, version = "1.0.0", extra: object = {}) => ({
  id,
  name: id,
  version,
  sdk: "^0.1.0",
  entry: { server: "server.js" },
  contributes: {
    vfsProviders: [
      { id: "zip", label: "Zip", extensions: [".zip"], signatures: [{ offset: 0, hex: "504b0304" }] },
    ],
  },
  ...extra,
});

describe("FsPluginDiscovery", () => {
  let temp: TempDir;
  let logger: RecordingLogger;
  let discovery: FsPluginDiscovery;

  const write = (folder: string, content: unknown, server = true) => {
    mkdirSync(folder, { recursive: true });
    writeFileSync(
      join(folder, "manifest.json"),
      typeof content === "string" ? content : JSON.stringify(content),
    );
    if (server) writeFileSync(join(folder, "server.js"), "export default {};");
  };

  beforeEach(() => {
    temp = createTempDir("plugin-discovery");
    logger = new RecordingLogger();
    discovery = new FsPluginDiscovery({
      builtinDir: join(temp.path, "app-plugins"),
      installedDir: join(temp.path, "config-plugins"),
      logger,
    });
  });
  afterEach(() => temp.remove());

  it("finds built-in plugins first, then installed ones, and maps their manifests", async () => {
    write(join(temp.path, "app-plugins", "text"), manifest("text"));
    write(join(temp.path, "config-plugins", "acme-zip", "1.0.0"), manifest("acme-zip"));
    const found = await discovery.discover();
    expect(found.map((plugin) => [plugin.kind, plugin.source, plugin.location])).toEqual([
      ["valid", "builtin", join(temp.path, "app-plugins", "text")],
      ["valid", "installed", join(temp.path, "config-plugins", "acme-zip", "1.0.0")],
    ]);
    const zip = found[1];
    expect(
      zip?.kind === "valid" ? zip.manifest.contributes.vfsProviders[0]?.signatures[0]?.bytes : undefined,
    ).toEqual(new Uint8Array([0x50, 0x4b, 0x03, 0x04]));
  });

  it("uses the newest version folder of an installed plugin and skips hidden folders", async () => {
    write(join(temp.path, "config-plugins", "zip", "1.2.0"), manifest("zip", "1.2.0"));
    write(join(temp.path, "config-plugins", "zip", "1.10.0"), manifest("zip", "1.10.0"));
    write(join(temp.path, "config-plugins", ".pending", "zip", "2.0.0"), manifest("zip", "2.0.0"));
    writeFileSync(join(temp.path, "config-plugins", "state.json"), "{}");
    const found = await discovery.discover();
    expect(found).toHaveLength(1);
    expect(found[0]?.kind === "valid" ? found[0].manifest.version : undefined).toBe("1.10.0");
    expect(logger.records.some((record) => record.message.includes("several version folders"))).toBe(true);
  });

  it("reports unreadable packages with the reason, never failing as a whole", async () => {
    const builtin = (name: string) => join(temp.path, "app-plugins", name);
    write(builtin("no-json"), "{ nope");
    write(builtin("bad-field"), { ...manifest("bad-field"), homepage: "x" });
    write(builtin("other-id"), manifest("something-else"));
    write(builtin("newer"), { ...manifest("newer"), manifestVersion: 3 });
    write(builtin("no-server"), manifest("no-server"), false);
    mkdirSync(builtin("empty"));
    write(join(temp.path, "config-plugins", "zip", "1.0.0"), manifest("zip", "2.0.0"));
    const found = await discovery.discover();
    const problems = Object.fromEntries(
      found.map((plugin) => [
        plugin.kind === "invalid" ? plugin.folderId : "?",
        plugin.kind === "invalid" ? plugin.problem.message : "valid",
      ]),
    );
    expect(problems["bad-field"]).toContain("manifest.json is invalid");
    expect({ ...problems, "bad-field": "checked above" }).toEqual({
      "bad-field": "checked above",
      empty: "manifest.json is missing",
      newer: "manifest.json has manifestVersion 3; this fdash reads version 1",
      "no-json": "manifest.json is not valid JSON",
      "no-server": "The server entry 'server.js' is missing",
      "other-id": "The manifest id 'something-else' differs from its folder 'other-id'",
      zip: "The manifest version '2.0.0' differs from its folder '1.0.0'",
    });
  });

  it("fails a plugin whose when clause has a syntax error and warns once about unknown keys", async () => {
    const commands = (when: string, other: string) => ({
      contributes: {
        commands: [
          { id: "x.a", title: "A", placements: ["palette"], when },
          { id: "x.b", title: "B", placements: ["palette"], when: other },
        ],
      },
    });
    write(join(temp.path, "app-plugins", "broken"), manifest("broken", "1.0.0", commands("ok", "a &&")));
    write(
      join(temp.path, "app-plugins", "future"),
      manifest("future", "1.0.0", commands("fancy && selectionCount > 0", "fancy || newer")),
    );
    write(
      join(temp.path, "app-plugins", "c-variant"),
      manifest("c-variant", "1.0.0", {
        contributes: {
          commands: [
            { id: "x.a", title: "A", placements: ["palette"], variants: [{ when: "(a", title: "B" }] },
          ],
        },
      }),
    );
    const [broken, variant, future] = await discovery.discover();
    expect(broken?.kind === "invalid" ? broken.problem.message : "valid").toBe(
      "manifest.json is invalid: contributes.commands.1.when: when 'a &&': Unexpected end of the clause at position 4",
    );
    expect(variant?.kind === "invalid" ? variant.problem.message : "valid").toBe(
      "manifest.json is invalid: contributes.commands.0.variants.0.when: when '(a': Expected ')' at position 2",
    );
    expect(future?.kind).toBe("valid");
    expect(logger.records.filter((record) => record.message.includes("unknown context keys"))).toEqual([
      expect.objectContaining({ fields: { pluginId: "future", keys: ["fancy", "newer"] } }),
    ]);
  });

  it("reads command icons and variant icons as sanitised SVG; an unsafe or missing icon fails the plugin", async () => {
    const withIcon = (icon: string) => ({
      contributes: {
        commands: [
          {
            id: "x.pack",
            title: "Pack",
            placements: ["palette"],
            icon,
            variants: [{ when: "targetCount > 1", title: "Pack all", icon: "icons/many.svg" }],
          },
        ],
      },
    });
    const good = join(temp.path, "app-plugins", "good");
    write(good, manifest("good", "1.0.0", withIcon("icons/pack.svg")));
    mkdirSync(join(good, "icons"));
    writeFileSync(join(good, "icons", "pack.svg"), '<svg viewBox="0 0 24 24"><path d="M0 0h24"/></svg>');
    writeFileSync(join(good, "icons", "many.svg"), '<svg viewBox="0 0 24 24"><circle r="2"/></svg>');
    const evil = join(temp.path, "app-plugins", "evil");
    write(evil, manifest("evil", "1.0.0", withIcon("icons/pack.svg")));
    mkdirSync(join(evil, "icons"));
    writeFileSync(join(evil, "icons", "pack.svg"), '<svg onload="alert(1)"/>');
    write(join(temp.path, "app-plugins", "lost"), manifest("lost", "1.0.0", withIcon("icons/pack.svg")));
    const [evilFound, goodFound, lostFound] = await discovery.discover();
    const command = goodFound?.kind === "valid" ? goodFound.manifest.contributes.commands[0] : undefined;
    expect(command?.iconSvg).toBe(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M0 0h24"/></svg>',
    );
    expect(command?.variants[0]?.iconSvg).toBe(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle r="2"/></svg>',
    );
    expect(evilFound?.kind === "invalid" ? evilFound.problem.message : "valid").toBe(
      "The icon 'icons/pack.svg' of command 'x.pack' uses the attribute onload on <svg>",
    );
    expect(lostFound?.kind === "invalid" ? lostFound.problem.message : "valid").toBe(
      "The icon 'icons/pack.svg' of command 'x.pack' is missing",
    );
  });

  it("reads file type icons as sanitised SVG and needs every page file", async () => {
    const contributes = {
      contributes: {
        fileTypes: [{ id: "text", title: "Text", extensions: [".txt"], icon: "icons/text.svg" }],
        viewers: [
          { id: "viewer.text", title: "Text", page: "ui/index.html", extensions: [".txt"], mobile: true },
        ],
      },
    };
    const complete = join(temp.path, "app-plugins", "complete");
    write(complete, manifest("complete", "1.0.0", contributes));
    mkdirSync(join(complete, "icons"));
    mkdirSync(join(complete, "ui"));
    writeFileSync(join(complete, "icons", "text.svg"), '<svg viewBox="0 0 24 24"><rect width="2"/></svg>');
    writeFileSync(join(complete, "ui", "index.html"), "<p>text</p>");
    const pageless = join(temp.path, "app-plugins", "pageless");
    write(pageless, manifest("pageless", "1.0.0", contributes));
    mkdirSync(join(pageless, "icons"));
    writeFileSync(join(pageless, "icons", "text.svg"), '<svg viewBox="0 0 24 24"><rect width="2"/></svg>');
    const [completeFound, pagelessFound] = await discovery.discover();
    const type =
      completeFound?.kind === "valid" ? completeFound.manifest.contributes.fileTypes[0] : undefined;
    expect(type?.iconSvg).toBe(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="2"/></svg>',
    );
    expect(pagelessFound?.kind === "invalid" ? pagelessFound.problem.message : "valid").toBe(
      "The page 'ui/index.html' of 'viewer.text' is missing",
    );
  });

  it("reads category icons as sanitised SVG and warns about category clashes and undeclared ones", async () => {
    const commands = (id: string, category: string) => [
      { id: `${id}.run`, title: "Run", placements: ["contextMenu"], category },
    ];
    const media = (id: string, title: string, icon?: string) => ({
      contributes: {
        commands: commands(id, "media"),
        categories: [{ id: "media", title, ...(icon === undefined ? {} : { icon }) }],
      },
    });
    const alpha = join(temp.path, "app-plugins", "alpha");
    write(alpha, manifest("alpha", "1.0.0", media("alpha", "Media", "icons/media.svg")));
    mkdirSync(join(alpha, "icons"));
    writeFileSync(join(alpha, "icons", "media.svg"), '<svg viewBox="0 0 24 24"><path d="M0 0h24"/></svg>');
    write(
      join(temp.path, "config-plugins", "beta", "1.0.0"),
      manifest("beta", "1.0.0", media("beta", "Beta")),
    );
    write(
      join(temp.path, "config-plugins", "gamma", "1.0.0"),
      manifest("gamma", "1.0.0", { contributes: { commands: commands("gamma", "my-tools") } }),
    );
    write(
      join(temp.path, "app-plugins", "broken"),
      manifest("broken", "1.0.0", media("broken", "Broken", "icons/none.svg")),
    );
    const found = await discovery.discover();
    const first = found.find((plugin) => plugin.kind === "valid" && plugin.manifest.id === "alpha");
    expect(first?.kind === "valid" ? first.manifest.contributes.categories[0]?.iconSvg : undefined).toBe(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path d="M0 0h24"/></svg>',
    );
    const broken = found.find((plugin) => plugin.kind === "invalid");
    expect(broken?.kind === "invalid" ? broken.problem.message : "valid").toBe(
      "The icon 'icons/none.svg' of category 'media' is missing",
    );
    expect(logger.records.map((record) => [record.level, record.message, record.fields])).toEqual([
      [
        "warn",
        "Plugin 'beta' declares command category 'media', which plugin 'alpha' declared first; its declaration is ignored",
        { category: "media", pluginId: "beta", winner: "alpha" },
      ],
      [
        "warn",
        "Command category 'my-tools' is not declared; its title is made from the id (plugins gamma)",
        { category: "my-tools", pluginIds: ["gamma"] },
      ],
    ]);
  });

  it("finds nothing when the folders do not exist", async () => {
    expect(await discovery.discover()).toEqual([]);
    expect(logger.records).toEqual([]);
  });
});
