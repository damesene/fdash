//! Counterpart of the probes of plugins in `PROBES` of `access.test.ts`.

use fdash_application::plugins::PluginCommandContext;
use fdash_application::ports::PluginPackageUpload;
use fdash_application::testing::test_path;
use fdash_application::use_cases::*;
use fdash_domain::UserIdentity;
use fdash_json::{Json, JsonObject};
use futures_util::FutureExt as _;
use futures_util::future::BoxFuture;

use super::access_probes::{Probe, Seen, probe};
use super::access_seeds::{FILE, FINISHED, PLUGIN};
use super::support::{bytes, job_id};

const COMMAND: &str = "checksum.sha256";

probe!(ListPlugins, |it, owner| {
    Seen::count(it.execute(owner).await, |list| list.plugins.len())
});
probe!(EnablePlugin, |it, owner| Seen::of(
    it.execute(owner, PLUGIN).await
));
probe!(DisablePlugin, |it, owner| Seen::of(
    it.execute(owner, PLUGIN).await
));
probe!(StagePluginInstall, |it, owner| {
    let upload = PluginPackageUpload {
        file_name: "new.fdash-plugin".to_owned(),
        size_bytes: None,
        data: bytes(&["p"]),
    };
    Seen::of(it.execute(owner, upload).await)
});
probe!(ConfirmPluginInstall, |it, owner| {
    Seen::of(it.execute(owner, "staged-token-0001").await)
});
probe!(RemovePlugin, |it, owner| Seen::of(
    it.execute(owner, PLUGIN, false).await
));
probe!(CancelPluginChange, |it, owner| Seen::of(
    it.execute(owner, PLUGIN).await
));
probe!(InvokePluginCommand, |it, owner| {
    let context = PluginCommandContext {
        selection: vec![test_path(FILE)],
        layout: "dual".to_owned(),
        pointer: "fine".to_owned(),
        ..PluginCommandContext::default()
    };
    Seen::of(it.execute(owner, PLUGIN, COMMAND, context).await)
});
probe!(ComputePluginColumn, |it, owner| {
    let paths = [test_path(FILE)];
    Seen::of(it.execute(owner, PLUGIN, "checksum.size", &paths).await)
});
probe!(SubmitPluginForm, |it, owner| {
    let values = Json::Object(JsonObject::default());
    Seen::of(it.execute(owner, PLUGIN, "form-1", &values).await)
});
probe!(CancelPluginForm, |it, owner| Seen::of(
    it.execute(owner, PLUGIN, "form-1").await
));
probe!(GetJobReport, |it, owner| Seen::of(
    it.execute(owner, &job_id(FINISHED)).await
));
probe!(ReadPluginAsset, |it, owner| {
    Seen::of(it.execute(owner, PLUGIN, "1.0.0", "ui/index.html").await)
});
probe!(CreateFileUrl, |it, owner| Seen::of(
    it.execute(owner, PLUGIN, &test_path(FILE)).await
));
probe!(GetPluginSettings, |it, owner| Seen::of(
    it.execute(owner, PLUGIN).await
));
probe!(UpdatePluginSettings, |it, owner| {
    let patch = PluginSettingsPatch {
        set: [("greeting", Json::from("Hi"))].into_iter().collect(),
        clear: Vec::new(),
    };
    Seen::of(it.execute(owner, PLUGIN, patch, 0).await)
});
probe!(GetFileHints, |it, owner| {
    let items = [FileHintRequest {
        path: test_path(FILE),
        probe: true,
        any_type: false,
        rendition: true,
        facts: false,
    }];
    Seen::of(it.execute(owner, &items, 128.0).await)
});
// Both read as the user in their token, which has to be signed as the use case that makes it does.
probe!(ReadRendition, |it, _owner| Seen::of(
    it.execute("token", None).await
));
probe!(ReadContentByCapability, |it, _owner| {
    Seen::of(it.execute("token", &|_| Ok(None)).await)
});
