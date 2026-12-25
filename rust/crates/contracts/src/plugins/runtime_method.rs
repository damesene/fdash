//! What describes a method of the plugin runtime.

use crate::schema::Schema;

/// One method of the plugin runtime's JSON-RPC transport.
#[derive(Debug)]
pub struct RuntimeMethod {
    pub name: &'static str,
    pub params: &'static Schema,
    /// `None` for a notification (no response).
    pub result: Option<&'static Schema>,
}
