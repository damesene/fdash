//! Counterpart of `@fastify/static` as the Node server uses it, and of
//! `apps/server/src/transport/http/static-cache.ts`: the files of the built web app.

mod content_type;
mod web_app;

pub use web_app::WebApp;
