//! Who performs a request and owns the records made by it.

use crate::ids::UserId;

/// Who performs a request. Every user-owned record carries the `id` of its owner.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct UserIdentity {
    pub id: UserId,
    pub display_name: String,
}

impl UserId {
    /// The single built-in user of v1.
    pub fn owner() -> Self {
        Self("owner".into())
    }
}

impl UserIdentity {
    pub fn owner() -> Self {
        Self {
            id: UserId::owner(),
            display_name: "Owner".to_owned(),
        }
    }
}
