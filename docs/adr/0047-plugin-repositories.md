# ADR-0047: Plugin repositories, an index file at any address

- **Status:** Accepted (owner, 2026-12-25) for what the first version has. Adding other repositories and `http:` are still open
- **Date:** 2026-12-25; the same day corrected by what the owner decided since: a repository is added by the full link to
  its file, a version names the plugin API and never an SDK or an fdash version, packages are `.fdplug`, and the sources
  of fdash's own plugins stay closed. Points marked **(not confirmed)** are proposals the owner has not decided
- **Built:** the first version, planned for 0.10.0, with the standard repository alone. What it has and what is left
  is in "The first version"

## Context

A plugin that is not built in is installed today by uploading its package (ADR-0012). The user has to find the
package, choose a version that works with their fdash and look for updates by hand. The owner wants to install and
update plugins from inside fdash, to choose a version and tell stable ones from others, to let users add
repositories of their own, and to start a standard repository of fdash, with Shelve Movies and Shelve Music as its first
plugins. It has to be simple and need no hosting besides GitHub.

Checked on 2026-12-25: a file at `raw.githubusercontent.com/<owner>/<repository>/HEAD/<file>` is served from the default
branch, is cached for 5 minutes and answers a conditional request with 304. An asset of a release answers with a
redirect to another host. GitHub's API gives a SHA-256 of each asset and says whether the release is immutable.

## Decision

**1. A repository is one JSON file, the index.** The user adds it by the full link to that file: any host and any file
name. There is no short form such as `owner/repository`, so fdash knows nothing of GitHub and never asks its API, which
allows 60 anonymous requests an hour. The link of the standard repository is
`https://raw.githubusercontent.com/fdash-app/plugins/HEAD/fdash-plugins.json`.

`http:` is allowed besides `https:`, with a warning when the repository is added and a mark beside it: whoever is on the way can
exchange the index and the packages. A redirect never leads from `https:` to `http:` when an index is read. **(not
confirmed, and not in the first version, which goes to `https:` only)**

```json
{
  "formatVersion": 1,
  "name": "fdash plugins",
  "homepage": "https://github.com/fdash-app/plugins",
  "plugins": [
    {
      "id": "shelve-movies",
      "name": "Shelve Movies",
      "description": "Sorts films into folders and names them by what is known about them.",
      "versions": [
        {
          "version": "0.2.0",
          "published": "2027-01-10T12:00:00Z",
          "api": "^0.6.0",
          "requires": ["tasks", "frame.tasks", "frame.kv"],
          "notes": "https://github.com/fdash-app/plugins/releases/tag/shelve-movies-v0.2.0",
          "package": {
            "url": "https://github.com/fdash-app/plugins/releases/download/shelve-movies-v0.2.0/shelve-movies-0.2.0.fdplug",
            "size": 412345,
            "sha256": "..."
          }
        },
        { "version": "0.1.0", "withdrawn": "It could leave subtitles behind. Update to 0.2.0." }
      ]
    }
  ]
}
```

- An unknown field is ignored, an unknown `formatVersion` is refused with a clear message. One bad plugin or version is
  left out and named; the others stay. The schema is `plugins/plugin-index.ts` of `contracts`.
- `api` and `requires` are those of the manifest: the range of plugin API versions and the capabilities the version cannot work
  without. They are all fdash needs to know whether a version fits. An SDK version says nothing about that, and there is
  no lowest fdash version, as the version of fdash says nothing about plugins (ADR-0020).
- Name and description are those of the newest version. The manifest has no author, licence or homepage, so the index has none.
  Permissions are not in it: what counts are those inside the package, which fdash shows before it installs (point 5).
- `package.url` is any `https:` or `http:` address, so an index can list plugins that live in repositories of others. The
  checksum comes with the index, so a package is as safe as the way the index came.
- A version is **stable** when its semver has no pre-release part (`1.2.0`), else a pre-release (`1.3.0-beta.1`). There is
  no second flag that could disagree. Build metadata (`1.2.0+7`) is not allowed, as it has no order.
- A **withdrawn** version has only its number and the reason: it is never offered, and who has it installed sees the reason. It names
  no package, so the package may be gone.
- Limits: 1 MiB, 500 plugins, 200 versions of a plugin. Texts are drawn as plain text, links only as `https:` or
  `http:`; pictures are not part of version 1.

**2. The index is generated, never written by hand.** The generator takes the packages of all releases and reads everything
from the manifests inside them; the withdrawn versions it takes from the index as it was. Tag `<id>-v<version>`, file name
`<id>-<version>.fdplug` and manifest have to agree. A broken version is left out and named, and spoils no other. A
published version never changes: when its package has other bytes than the index says, the entry stays, so fdash refuses the
exchanged package, and the generator reports it each time. A version whose release is gone is not listed any more.

The generator lives with the sources of fdash's own plugins first (see "The standard repository"), without dependencies and
apart from everything about GitHub. It moves to `@fdash-app/plugin-sdk` as the command `fdash-plugin-index` when the SDK is
on npm and fdash reads the format; a template repository for others comes with it.

**3. fdash chooses the version, the user may choose another.** Offered is the newest stable version whose `api` and
`requires` this fdash meets. The version list holds all others: pre-releases after "Show pre-releases", and those that do
not fit, with the reason. An update is a newer version by the same rule; whoever has a pre-release is also offered
newer pre-releases. An older version can be installed on purpose, with the warning that it may not read data of the newer.

**4. An installed plugin remembers its repository, and updates come only from there.** `plugins/state.json` holds the id of
the repository beside the version. A plugin's id names its settings, its data and its stored keys, so a plugin of the
same id from elsewhere would get them. Therefore:

- the same id in two repositories is listed twice, each with its repository;
- installing it from another source than the installed one says so, and starts with new settings and data unless the
  user keeps them on purpose;
- an uploaded package has no repository and gets no updates, until the user installs the plugin from one;
- ids of built-in plugins are never offered; they come with fdash.

**5. The download ends in the installation of today.** fdash compares size and SHA-256 while it downloads, and hands the
package to `PluginPackageManager.stage_install`. What the user confirms are the permissions of the manifest inside the
package, not those of the index. An update that asks for more than the installed version names what is new first and marks it. The change
takes effect at the restart (ADR-0012). Several updates can wait for one restart.

**6. Network and files are the work of a worker.** Reading an index and downloading a package run in a worker process
(principle 3): only `https:` and `http:`, at most 5 redirects, limits on time and size. The server gets a checked index or a finished
file.

**7. fdash asks only when the user does.** Nothing is requested at the start or in the background. Opening "Available" reads
an index older than an hour again; "Check for updates" does it at once. The last index is kept, so the page works
without a connection and says how old it is. No update installs itself.

**8. The standard repository is on the list from the start** and marked as the one of fdash. **(The rest of this point is not
confirmed and not in the first version.)** It can be switched off, not changed or removed. Adding another one shows the trust statement: whoever runs that repository decides what its
plugins do, and fdash does not check them. Every plugin shows which repository it comes from.

**9. In the app** the plugins page gets the tabs "Installed" (with updates) and "Available" (search, install, choose a
version) and the page "Repositories...". A plugin is uninstalled on "Installed" only: its entry in "Available" says that it
is installed, with its version, and offers an update or another version (owner, 2026-12-25). The web part is a module (`plugin-repositories`, ADR-0031). The list of
repositories belongs to the installation, not to a user, and only who may manage plugins changes it.

**The standard repository** is `fdash-app/plugins`: the generated index and one release for each version of a plugin, with its
package. It holds no sources. They stay closed, in the private `fdash-app/plugins-source`, so the index is made from
packages and not by looking through folders of a public repository. A tag there builds and tests the plugin, makes the release
in `fdash-app/plugins` and then commits the index, in this order, so an index never names a package that is missing. A run
that ended halfway is finished by running it again. Shelve is two plugins there, `shelve-movies` and `shelve-music`, over a
private kit that each has in its bundle.

## The first version

It has the standard repository and no way to add or to switch off one (owner, 2026-12-25).
The model, the state, the API and the pages work with a list of repositories with ids, so others can follow without a
change of their shape. Left for later: adding, switching off and removing a repository with the page "Repositories..." and
its trust statement, `http:`, signatures, cancelling a download, and a proxy for the requests of the server.

- **The process.** `fdash-server --fdash-fetch-plugin` reads one index or downloads one package and ends. It
  writes no file: it answers over the link, and the server stages the bytes as those of an upload. It goes to `https:` only,
  follows at most 5 redirects, and has 30 seconds for an index and 5 minutes for a package. An index is asked for with the
  `ETag` of the last one. The server kills the process when it is silent for
  too long (45 seconds for the answer, 30 seconds within a download). It does not when the browser goes away or a proxy gives
  up: what a request began ends (as for every request), so the package is staged and discarded unconfirmed after 30 minutes.
- **No private address.** After the lookup of a host, addresses of this machine, of private networks and of
  links are refused, also inside an IPv6 address that is translated to IPv4, and the connection goes to the addresses that were checked. A repository on a home network needs
  another decision, together with `http:`.
- **Checks.** Size and SHA-256 are compared before the package counts as complete, so a wrong one is never unpacked. Then the
  id and the version in the manifest have to be those of the index. `api` and `requires` of the index only choose what
  is offered; the install check reads those of the manifest.
- **State.** `plugins/repositories.json` keeps the last index of each repository. It is a copy: a file that cannot be read
  counts as none. `plugins/state.json` (version 2) has the repository of a plugin.
- **Another source.** An upload and a repository are two sources, and so are two repositories. Installing over a plugin from
  another source deletes its settings and data at the restart, unless the user ticks "Keep its settings and stored data"
  (owner, 2026-12-25). A plugin that was switched off stays off. The record names the new source only after the data are gone;
  until then the plugin does not run, and the next start tries again.
- **A repository that does not answer** is no error of fdash. The page says why, keeps what it knew with its age, and the
  installed plugins work. A repository on GitHub that is private answers like one that does not exist (404).
- **Tests** use a repository on their own machine: `FDASH_TEST_PLUGIN_REPOSITORY` replaces the standard one. It takes only an
  `http:` address of this machine with a port, stops the start with any other, and is logged as a warning. No setting
  allows `http:` elsewhere.

## What this does not protect against

The index and the packages come from the same place. The checksum finds a damaged or exchanged package, not a repository
whose owner is malicious or whose account was taken over. That needs signatures with a key fdash remembers; a field for
them can be added to version 1 later without breaking it. Until then the protection is the trust in the repository,
the shown permissions, and that nothing updates by itself. Over `http:` not even the way to the repository is protected.

An index names the addresses of its packages, so its owner chooses where the server sends requests. Private
addresses are refused (see above), which is a condition for letting users add repositories. What stays: a request to any
`https:` server with a public address, from the address of this server. That can be a device at home too: with IPv6 it
often has a public address, which nothing tells apart from a server elsewhere. The other way round, a network whose own DNS
gives a private address for GitHub (split DNS, some filters) cannot use the repository; the log says why.

## Alternatives considered

- **Read GitHub's releases directly, without an index.** No file to keep, but the API allows 60 requests an hour, the
  permissions and the API range are only inside each package, and it ties fdash to GitHub.
- **`owner/repository` as a short form.** Shorter to type, but a rule about GitHub in fdash, and a file name nobody could
  choose. A link can be copied from anywhere.
- **Only `https:`.** Safer, but a repository on a home network often has no certificate.
- **One central list, as Obsidian has it.** Every author would need the approval of fdash, and users could not add their own.
- **npm as the store.** Versions, tags and checksums exist, but a user would need npm terms, and packages would have to
  change their format.
- **GitHub Pages for the index.** Works with this decision too, as any `https:` address does, but needs one more thing
  switched on.
- **Automatic updates.** Code with the rights of fdash would change without anyone looking. Can be a setting later.

## Consequences

- The package format does not change; an uploaded package stays possible.
- `plugins/state.json` gets the repository of a plugin; its version 2 cannot be read by fdash 0.9. The list of repositories
  gets a file of its own when users can change it.
- The SDK has to be on npm before others can use the generator and a template.
- A private GitHub repository does not work in version 1, as fdash would need a token.
- The format, the generator and the release of fdash's own plugins do not need fdash and come first, then reading and
  installing in fdash (the first version), then the generator in the SDK and the template.
