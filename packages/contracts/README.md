# @fdash-app/contracts

The wire formats of [fdash](https://github.com/fdash-app/fdash) as zod schemas (HTTP, WebSocket,
worker and plugin protocols, the plugin manifest). Published only as the dependency of
`@fdash-app/plugin-sdk`. Its version is its own, not that of the plugin API. Plugins import the SDK, not this package: its
other exports are fdash internals and change without notice. Apache-2.0.
