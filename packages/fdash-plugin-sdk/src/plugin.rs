use std::cell::RefCell;

use crate::lifecycle::{Activation, HelloReply, HostHello, Lifecycle};
use crate::types::PluginError;

thread_local! {
    /// What fdash offers in this process.
    static OFFERED: RefCell<Vec<String>> = RefCell::default();
}

/// Whether fdash offers a capability here, for one that the plugin only [uses](Plugin::USES). False before the handshake.
pub fn offered(capability: &str) -> bool {
    OFFERED.with_borrow(|offered| offered.iter().any(|name| name == capability))
}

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

/// The version of the plugin API (`fdash:plugin`) this SDK is made for, not the version of the SDK. fdash runs the
/// plugin from this version on, within its line (`^0.6.1`).
pub const PLUGIN_API_VERSION: &str = "0.6.1";

fn owned(names: &[&str]) -> Vec<String> {
    names.iter().map(|name| (*name).to_owned()).collect()
}

impl<P: Plugin> Lifecycle for P {
    async fn hello(hello: HostHello) -> Result<HelloReply, PluginError> {
        OFFERED.replace(hello.capabilities);
        Ok(HelloReply {
            api_version: PLUGIN_API_VERSION.to_owned(),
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

#[cfg(test)]
mod tests {
    use std::pin::pin;
    use std::task::{Context, Poll, Waker};

    use super::{Lifecycle, Plugin, offered};
    use crate::lifecycle::{HostHello, RunContext};

    struct Hello;

    impl Plugin for Hello {
        const REQUIRES: &'static [&'static str] = &["commands"];
    }

    #[test]
    fn a_plugin_can_ask_what_fdash_offers() {
        assert!(!offered("forms"));
        let hello = <Hello as Lifecycle>::hello(HostHello {
            host_version: "test".to_owned(),
            api_versions: Vec::new(),
            capabilities: vec!["commands".to_owned(), "forms".to_owned()],
            context: RunContext::Host,
            plugin_id: "hello".to_owned(),
        });
        let answered = pin!(hello).poll(&mut Context::from_waker(Waker::noop()));
        assert!(matches!(answered, Poll::Ready(Ok(reply)) if reply.requires == ["commands"]));
        assert!(offered("forms"));
        assert!(!offered("log"));
    }
}
