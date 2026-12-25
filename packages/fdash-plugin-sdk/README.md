# fdash-plugin-sdk

What a plugin of [fdash](https://github.com/fdash-app/fdash) in Rust is written with. Apache-2.0, so a plugin may
use any licence. fdash's own plugins `checksum`, `renditions` and `archive-zip` use it.

It is not on crates.io yet, and its API may still change. Its version is that of the plugin interface it speaks
(`fdash:plugin@0.5.0` in `packages/contracts/wit`), not a count of its own changes.

A type implements `Plugin` and the trait of each interface it offers, and `export!` makes a component of it:

```rust
use fdash_plugin_sdk::commands::{Action, CommandRequest, Commands, Message, MessageLevel};
use fdash_plugin_sdk::failure;
use fdash_plugin_sdk::types::{CallInfo, ErrorCode, PluginError};

struct Hello;

impl fdash_plugin_sdk::Plugin for Hello {
    const REQUIRES: &'static [&'static str] = &["commands"];
}

impl Commands for Hello {
    async fn invoke(_call: CallInfo, request: CommandRequest) -> Result<Action, PluginError> {
        match request.command_id.as_str() {
            "hello.count" => {
                let text = format!("{} selected", request.selection.len());
                Ok(Action::ShowMessage(Message { level: MessageLevel::Info, text }))
            }
            other => Err(failure(ErrorCode::Unsupported, format!("Unknown command '{other}'"))),
        }
    }
}

fdash_plugin_sdk::export!(Hello: commands);
```

- The interfaces are those of `packages/contracts/wit`; `docs/plugins.md` describes them, the manifest and the limits.
- `files`, `source`, `outputs`, `Incoming` and `Outgoing` are the streams; dropped before its end, an outgoing one
  fails for its reader.
- `offered("log")` tells whether fdash has a capability that the plugin only uses (`Plugin::USES`).
- While a call waits, fdash may make others: no borrow of shared state may live across an `.await`.
- A panic ends the plugin's process. Return a `PluginError` instead (`failure`).

Built for `wasm32-unknown-unknown` as a `cdylib`, the module becomes a component with
`tooling/rust-plugins/component` of the repository, or with `wasm-tools component new`.
