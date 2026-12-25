# ADR-0046: A plugin's page uses the store of its plugin

- **Status:** Accepted (the owner, 2026-12-25; part of 0.9.0)
- **Date:** 2026-12-25

## Context

A page starts tasks of its plugin (ADR-0045), but the result of a task is a plan or a report for fdash, and the
page gets neither. The state a page saves is small (16 KiB) and belongs to one tab. A page that lists what a
task found, or keeps the choices the user made for a thousand files, has no place for them.

The plugin's server code has one: `t.kv`, with the scopes `user` and `global`. Its keys and values are limited, the
sum was not: a plugin could fill the database.

## Decision

1. **Frame calls** `kv.get`, `kv.set`, `kv.delete` and `kv.list` behind the capability `frame.kv`, in the SDK as
   `page.kv`. They reach what the plugin stored in the scope `user`, for the user of the page.
2. **Never `global`, never settings.** The calls name no scope. What a plugin keeps for all users, and any token
   it put there, does not reach a browser through them. Secrets are settings and stay write-only.
3. **The core decides.** Four routes under `/plugins/:id/kv` share one use case: it asks the access policy, wants an
   enabled plugin that lists `frame.kv` (`PERMISSION_DENIED` otherwise) and then uses the same store, with the same
   limits, as the plugin's code.
4. **A limit for all data of a plugin:** 64 MiB, over every scope and user, keys included, for its code and its pages
   alike. A write that would pass it is refused with `VALIDATION_ERROR`. Overwriting with something smaller and
   deleting always work, so a full plugin can tidy up. The store counts a plugin once and keeps the number.
5. No message tells a page that a value changed. It hears when a task ends (`job.changed`) and reads then.

## Alternatives considered

- **Hand the task's result to the page.** Then the result has to be stored with the job, needs limits of its own
  and is gone when the job is.
- **A scope in the calls, `global` refused.** The same effect with one more thing to get wrong.
- **A limit per user.** Fairer with many users, but the database is shared, and v1 has one user.
- **A setting for the limit.** Nobody could say what to set; it can come when a plugin needs more.
- **Browser storage.** The page has an opaque origin and gets none, and it would be on one device only.

## Consequences

- What a plugin keeps in the scope `user` can be read by its pages once it lists `frame.kv`; a token of the user belongs
  into a secret setting. The author's guide says so.
- A page and a task may write the same key; the last one wins. Plugins give each writer keys of its own.
- `PluginKvStore::set` takes the limit and answers whether it wrote (port change).
