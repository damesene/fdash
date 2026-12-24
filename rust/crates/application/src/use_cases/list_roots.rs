//! Counterpart of `packages/application/src/use-cases/list-roots.ts`.

use fdash_domain::{Root, UserIdentity};

use super::not_ported::not_ported;

use_case! {
    /// Lists the configured roots the user may read, in configuration order.
    ListRoots
}

impl ListRoots {
    pub async fn execute(&self, identity: &UserIdentity) -> Vec<Root> {
        let listed = not_ported("ListRoots", (&self.deps, identity)).await;
        listed.unwrap_or_default()
    }
}
