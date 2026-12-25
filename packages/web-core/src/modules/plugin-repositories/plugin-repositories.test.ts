import type { PluginDto, PluginRepositoryDto, RepositoryPluginDto } from "@fdash-app/contracts";
import { describe, expect, it } from "vitest";
import { availablePlugins, installedOrigin, updatablePlugins } from "./available-plugins.ts";
import { downloadProblem, misfitText } from "./repository-texts.ts";
import { versionChoices } from "./version-choices.ts";

const clock: RepositoryPluginDto = {
  id: "clock",
  name: "Clock",
  description: "Shows the time",
  offered: "1.1.0",
  versions: [
    { version: "2.0.0-beta.1", prerelease: true, size: 10 },
    { version: "1.1.0", prerelease: false, size: 10 },
    { version: "1.0.0", prerelease: false, withdrawn: "It stopped at noon." },
    {
      version: "0.9.0",
      prerelease: false,
      size: 10,
      misfit: { kind: "api", needs: "^0.1.0", has: ["0.6.0"] },
    },
  ],
};
const alarm: RepositoryPluginDto = { id: "alarm", name: "Alarm", versions: [], offered: "1.0.0" };

function repository(id: string, plugins: RepositoryPluginDto[]): PluginRepositoryDto {
  return {
    id,
    name: id,
    url: `https://example.org/${id}.json`,
    standard: id === "main",
    plugins,
    skipped: [],
  };
}

function installed(version: string, more: Partial<PluginDto> = {}): PluginDto {
  return {
    ...{ id: "clock", name: "Clock", version, source: "installed", status: "enabled", commands: [] },
    ...{ permissions: { fs: "none", network: [] }, repository: "main" },
    ...more,
  };
}

const main = repository("main", [clock, alarm]);
const withUpdate = repository("main", [{ ...clock, update: "1.1.0" }, alarm]);

function only(repositories: PluginRepositoryDto[], plugins: PluginDto[]) {
  const [found] = availablePlugins(repositories, plugins, "clock");
  if (found === undefined) throw new Error("Clock is not listed");
  return found;
}

describe("the plugins a repository offers", () => {
  it("lists them by name and searches names, descriptions and ids", () => {
    const names = (search: string) =>
      availablePlugins([main], [], search).map((available) => available.plugin.name);
    expect(names("")).toEqual(["Alarm", "Clock"]);
    expect(names(" THE TIME ")).toEqual(["Clock"]);
    expect(names("nothing")).toEqual([]);
  });

  it("lists the same id of two repositories twice", () => {
    const found = availablePlugins([main, repository("other", [clock])], [], "clock");
    expect(found.map((available) => available.key)).toEqual(["main/clock", "other/clock"]);
  });

  it("offers to install, to update, or nothing when the installed one is the newest", () => {
    expect(only([main], []).action).toEqual({ kind: "install", version: "1.1.0" });
    expect(only([withUpdate], [installed("1.0.0")]).action).toEqual({ kind: "update", version: "1.1.0" });
    expect(only([main], [installed("1.1.0")]).action).toBeNull();
  });

  it("offers to replace a plugin from elsewhere, never as an update", () => {
    const { repository: _, ...uploaded } = installed("1.0.0");
    expect(only([main], [uploaded]).action).toEqual({ kind: "replace", version: "1.1.0" });
    expect(only([main], [installed("1.0.0", { repository: "other" })]).action?.kind).toBe("replace");
    expect(installedOrigin([main], uploaded)).toBeNull();
  });

  it("offers nothing while a change waits for the restart", () => {
    const waiting = installed("1.0.0", { pending: { kind: "upgrade", version: "1.1.0" } });
    expect(only([withUpdate], [waiting]).action).toBeNull();
    expect(installedOrigin([withUpdate], waiting)?.update).toBeUndefined();
  });
});

describe("an installed plugin of a repository", () => {
  it("knows its update and why its version was withdrawn", () => {
    expect(installedOrigin([withUpdate], installed("1.0.0"))).toMatchObject({
      key: "main/clock",
      update: "1.1.0",
      withdrawn: "It stopped at noon.",
    });
    expect(updatablePlugins([withUpdate], [installed("1.0.0")])).toHaveLength(1);
    expect(updatablePlugins([main], [installed("1.1.0")])).toEqual([]);
  });

  it("keeps its repository when that does not list it any more", () => {
    expect(installedOrigin([repository("main", [])], installed("1.0.0"))?.repository.id).toBe("main");
  });
});

describe("the versions to choose from", () => {
  it("hides pre-releases until asked, and keeps versions that cannot be installed", () => {
    const list = versionChoices(only([main], []), false);
    expect(list.hidden).toBe(1);
    expect(list.choices.map(({ version, installable }) => [version.version, installable])).toEqual([
      ["1.1.0", true],
      ["1.0.0", false],
      ["0.9.0", false],
    ]);
    expect(versionChoices(only([main], []), true).choices[0]).toMatchObject({ installable: true });
  });

  it("shows an installed pre-release, which cannot be installed again", () => {
    const list = versionChoices(only([main], [installed("2.0.0-beta.1")]), false);
    expect(list.choices[0]).toMatchObject({ current: true, installable: false });
  });

  it("offers the same version from this repository to who has it from elsewhere", () => {
    const list = versionChoices(only([main], [installed("1.1.0", { repository: "other" })]), false);
    expect(list.choices[0]).toMatchObject({ current: false, installable: true });
  });
});

describe("the texts of a repository", () => {
  it("names why a download failed, when the repository is the reason", () => {
    const error = { kind: "api", code: "IO_ERROR", message: "" } as const;
    expect(downloadProblem({ ...error, details: { problem: "wrongChecksum" } })?.key).toBe(
      "pluginRepositories.problems.wrongChecksum",
    );
    expect(downloadProblem({ ...error, details: { problem: "toString" } })).toBeNull();
    expect(downloadProblem(error)).toBeNull();
    expect(downloadProblem({ kind: "network", message: "" })).toBeNull();
  });

  it("names what a version needs", () => {
    expect(misfitText({ kind: "api", needs: "^0.1.0", has: ["0.6.0", "0.5.0"] }).values).toEqual({
      needs: "^0.1.0",
      has: "0.6.0, 0.5.0",
    });
    expect(misfitText({ kind: "capabilities", missing: ["tasks"] }).values).toEqual({ missing: "tasks" });
  });
});
