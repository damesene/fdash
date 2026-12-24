//! Counterpart of `packages/contracts/src/generated/plugin-runtime-methods.ts`.

use crate::schema::Schema;

/// One method of the plugin runtime's JSON-RPC transport.
#[derive(Debug)]
pub struct RuntimeMethod {
    pub name: &'static str,
    pub params: &'static Schema,
    /// `None` for a notification (no response).
    pub result: Option<&'static Schema>,
}
