//! Counterpart of `packages/application/src/use-cases/list-roots.ts`.

use fdash_domain::{Root, UserIdentity};

use crate::ports::{AccessAction, AccessResource};

use_case! {
    /// Lists the configured roots the user may read, in configuration order.
    ListRoots
}

impl ListRoots {
    pub async fn execute(&self, identity: &UserIdentity) -> Vec<Root> {
        let mut visible = Vec::new();
        for root in self.deps.roots.list() {
            let resource = AccessResource::Root(root.path.root_id().clone());
            let check = self
                .deps
                .access
                .check(identity, AccessAction::Read, resource);
            if check.await.is_ok() {
                visible.push(root.clone());
            }
        }
        visible
    }
}
