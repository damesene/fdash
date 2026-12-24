//! Counterpart of `packages/adapters-node/src/system/uuid-v7-id-generator.ts`.

use fdash_application::ports::IdGenerator;
use uuid::Uuid;

/// Time-sortable `UUIDv7` ids.
#[derive(Debug, Clone, Copy, Default)]
pub struct UuidV7IdGenerator;

impl IdGenerator for UuidV7IdGenerator {
    fn next(&self) -> String {
        Uuid::now_v7().to_string()
    }
}
