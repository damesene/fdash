//! What a plugin stored for the user, for the plugin's pages (ADR-0046).

use fdash_domain::{DomainError, UserIdentity};
use fdash_json::{Json, WireText};

use crate::plugins::{PluginStoreCaller, PluginStoreRequest, StoreScope};
use crate::ports::AccessAction;

use super::plugin_screens::SCREENS;

/// The capability a plugin declares for pages that use its store (ADR-0020).
const FRAME_KV: &str = "frame.kv";

/// What a page may ask of the store. There is no scope to name: a page reaches the user's data only.
#[derive(Debug, Clone, PartialEq)]
pub enum PageStoreRequest {
    Get { key: WireText },
    Set { key: WireText, value: Json },
    Delete { key: WireText },
    List { prefix: Option<WireText> },
}

use_case! {
    /// Reads or changes what a plugin stored for the user, for a page of the plugin. Only for an enabled plugin
    /// that declares `frame.kv` or draws by `screens`, with the limits the plugin's own code has.
    UsePluginData
}

impl UsePluginData {
    /// The value or the list of keys; `None` for an absent key and after a change.
    pub async fn execute(
        &self,
        identity: &UserIdentity,
        plugin_id: &str,
        request: PageStoreRequest,
    ) -> Result<Option<Json>, DomainError> {
        let deps = &self.deps;
        let scope = StoreScope::User;
        let (action, request) = match request {
            PageStoreRequest::Get { key } => {
                (AccessAction::Read, PluginStoreRequest::KvGet { scope, key })
            }
            PageStoreRequest::List { prefix } => {
                let list = PluginStoreRequest::KvList { scope, prefix };
                (AccessAction::Read, list)
            }
            PageStoreRequest::Set { key, value } => {
                let set = PluginStoreRequest::KvSet { scope, key, value };
                (AccessAction::Control, set)
            }
            PageStoreRequest::Delete { key } => {
                let delete = PluginStoreRequest::KvDelete { scope, key };
                (AccessAction::Control, delete)
            }
        };
        deps.check_plugin(identity, action, plugin_id).await?;
        let plugin = deps.plugin_of_page(plugin_id, &[FRAME_KV, SCREENS]).await?;
        let caller = PluginStoreCaller {
            plugin_id: plugin.plugin.id.clone(),
            user_id: identity.id.clone(),
            device: None,
        };
        deps.plugin_store.handle(&caller, request).await
    }
}
