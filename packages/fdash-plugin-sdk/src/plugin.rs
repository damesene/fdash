use crate::lifecycle::{Activation, HelloReply, HostHello, Lifecycle};
use crate::types::PluginError;

/// What every plugin says about itself. The manifest names the same capabilities.
#[expect(
    async_fn_in_trait,
    reason = "a component has one thread, so nobody needs the futures to be Send"
)]
pub trait Plugin {
    /// Capabilities without which the plugin cannot work.
    const REQUIRES: &'static [&'static str];
    /// Capabilities it uses where they exist.
    const USES: &'static [&'static str] = &[];

    /// Once, before any other call; not in a job.
    async fn activate(_activation: Activation) -> Result<(), PluginError> {
        Ok(())
    }

    /// Before fdash stops the plugin; short.
    async fn deactivate() -> Result<(), PluginError> {
        Ok(())
    }
}

fn owned(names: &[&str]) -> Vec<String> {
    names.iter().map(|name| (*name).to_owned()).collect()
}

impl<P: Plugin> Lifecycle for P {
    async fn hello(_hello: HostHello) -> Result<HelloReply, PluginError> {
        Ok(HelloReply {
            sdk_version: env!("CARGO_PKG_VERSION").to_owned(),
            requires: owned(P::REQUIRES),
            uses: owned(P::USES),
        })
    }

    async fn activate(activation: Activation) -> Result<(), PluginError> {
        <P as Plugin>::activate(activation).await
    }

    async fn deactivate() -> Result<(), PluginError> {
        <P as Plugin>::deactivate().await
    }
}
