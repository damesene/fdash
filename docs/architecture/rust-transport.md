# Transport of the Rust core

Part of the [architecture overview](../architecture.md). The Rust core (ADR-0040, [plan](../progress/rust-plan.md))
answers the same HTTP and WebSocket API as the Node server; `pnpm test:conformance` runs the same cases
against both ([testing](../testing.md)).

- **`fdash-core-api`** is the core API without an HTTP library. `match_route` finds the route of a method
  and a path, `CoreApi` checks the request against its contract, resolves the identity, calls the use case
  and writes the answer. Unlike in Node, the stream routes (file content, uploads, downloads, renditions,
  plugin pages) are here too: they take a `StreamRequest` and answer a `StreamResponse` (status, headers and
  a body of bytes), with ranges, content headers and every `Content-Security-Policy`.
- **`fdash-server`, `src/http/`** is all that is HTTP, and the only place besides `src/ws/` and
  `src/static_files/` with types of `axum` or `hyper`: the CSRF and Origin rules (`origin_guard.rs`), JSON
  bodies and their limits, and what is left of a refused body (`incoming_body.rs`: up to 1 MiB is read, for
  more the connection is closed).
- **`src/ws/`** gives each client an `EventSession` of the core API and an outbox. Publishers never wait for a
  client: one that is more than 1 MiB behind is closed with 1013 and reloads its state when it reconnects.
- **`src/static_files/`** holds the built web app in memory, read once at the start, so no path of a request
  reaches the file system.

## A request that is given up

When a browser goes away, the future of its request is dropped, where Node would run it to its end. Work that
must not stop half way therefore runs in a task of its own (`core-api/src/dispatch/own_task.rs`). A panic in
a request becomes an `IO_ERROR` answer, as an exception does in Node.

## Connections

`serve.rs` accepts connections itself and serves each with `hyper` in a task (`connection.rs`), because
`axum::serve` has no time limits. The limits are those the Node server has through Node and Fastify
(`HttpOptions`):

| Waiting for                           | Limit | Node                         |
| ------------------------------------- | ----- | ---------------------------- |
| all headers of a request              | 60 s  | `headersTimeout`             |
| the next request on a kept connection | 72 s  | Fastify's `keepAliveTimeout` |
| the `hello` of a WebSocket client     | 10 s  | the same, in our code        |
| the pong of a ping, sent every 30 s   | 30 s  | the same, in our code        |

A request whose headers have come is never cut, however long its body, its answer or its WebSocket lasts. A
connection over a limit is closed without an answer (Node sends 408 for late headers), and answers carry no
`Keep-Alive` hint.

At its end the server takes no more connections, closes the event connections and those that wait for a request,
and waits for the requests that still run; the caller limits how long.
