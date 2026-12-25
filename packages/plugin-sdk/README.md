# @fdash-app/plugin-sdk

The SDK for [fdash](https://github.com/fdash-app/fdash) plugins. Apache-2.0, so a plugin may use
any licence.

| Entry                           | For                                                                                 |
| ------------------------------- | ----------------------------------------------------------------------------------- |
| `@fdash-app/plugin-sdk/server`  | Server code: `definePlugin` (commands, tasks, VFS providers, operations), `actions` |
| `@fdash-app/plugin-sdk/web`     | Pages in fdash's sandboxed iframes (viewers, pages in tabs): `connect(window)`      |
| `@fdash-app/plugin-sdk/testing` | Tests: `createPluginHarness`, your server code against an in-memory fdash           |

Start from the plugin template (`templates/plugin` in the fdash repository) and read the plugin
guide (`docs/plugins.md`). A plugin depends on the version of the plugin API, which it
declares in its manifest's `api` range. The SDK helps to develop against one version of it
(`PLUGIN_API_VERSION`) and has a version of its own. Both are `0.x` and experimental until fdash 1.0.
