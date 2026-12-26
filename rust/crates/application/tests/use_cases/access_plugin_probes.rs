//! One request to each use case of plugins, for `access.rs`.

use fdash_application::SettingsChange;
use fdash_application::ports::{Clock as _, PluginPackageUpload, TextEncoding, UrlSigner as _};
use fdash_application::screens::NewScreen;
use fdash_application::testing::{FakeClock, FakeUrlSigner, test_path};
use fdash_application::text_scans::TextAt;
use fdash_application::use_cases::*;
use fdash_domain::UserIdentity;
use fdash_json::{Json, JsonObject, from_integer};
use futures_util::FutureExt as _;
use futures_util::future::BoxFuture;

use super::access_probes::{Probe, Seen, probe};
use super::access_seeds::{
    COLUMN, COMMAND, FILE, FINISHED, FORM, NEW_PACKAGE, OPEN_SCREEN, PLUGIN, RENDITION, SCREEN,
    STAGED_TOKEN, command_context,
};
use super::support::{bytes, job_id};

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
        file_name: NEW_PACKAGE.to_owned(),
        size_bytes: None,
        data: bytes(&["p"]),
        origin: None,
    };
    Seen::of(it.execute(owner, upload).await)
});
probe!(ConfirmPluginInstall, |it, owner| {
    Seen::of(it.execute(owner, STAGED_TOKEN, false).await)
});
probe!(RemovePlugin, |it, owner| Seen::of(
    it.execute(owner, PLUGIN, false).await
));
probe!(CancelPluginChange, |it, owner| Seen::of(
    it.execute(owner, PLUGIN).await
));
probe!(ListPluginRepositories, |it, owner| {
    Seen::count(it.execute(owner).await, Vec::len)
});
probe!(RefreshPluginRepository, |it, owner| Seen::of(
    it.execute(owner, "fdash", false).await
));
probe!(DownloadPlugin, |it, owner| {
    Seen::of(it.execute(owner, "fdash", "tidy", "1.0.0").await)
});
probe!(InvokePluginCommand, |it, owner| {
    Seen::of(
        it.execute(&owner.into(), PLUGIN, COMMAND, command_context())
            .await,
    )
});
probe!(StartPluginTask, |it, owner| {
    let task = "scan".to_owned();
    Seen::of(
        it.execute(&owner.into(), PLUGIN, task, Json::Null, None)
            .await,
    )
});
probe!(OpenPluginScreen, |it, owner| {
    let screen = NewScreen {
        session: "session-new".to_owned(),
        plugin_id: PLUGIN.to_owned(),
        screen_id: SCREEN.to_owned(),
        opening: Json::Null,
    };
    Seen::of(it.execute(&owner.into(), screen).await)
});
probe!(SendScreenMessages, |it, owner| {
    let screen = (PLUGIN, SCREEN);
    let sent = it.execute(owner, screen, OPEN_SCREEN, vec![(1, Json::Null)]);
    Seen::of(sent.await)
});
probe!(ClosePluginScreen, |it, owner| {
    let screen = (PLUGIN, SCREEN);
    Seen::of(it.execute(owner, screen, OPEN_SCREEN).await)
});
probe!(UsePluginData, |it, owner| {
    let key = "a".into();
    let read = it.execute(owner, PLUGIN, PageStoreRequest::Get { key });
    Seen::of(read.await)
});
probe!(ComputePluginColumn, |it, owner| {
    let paths = [test_path(FILE)];
    Seen::of(it.execute(&owner.into(), PLUGIN, COLUMN, &paths).await)
});
probe!(SubmitPluginForm, |it, owner| {
    let values = Json::Object(JsonObject::default());
    Seen::of(it.execute(&owner.into(), PLUGIN, FORM, &values).await)
});
probe!(CancelPluginForm, |it, owner| Seen::of(
    it.execute(owner, PLUGIN, FORM).await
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
probe!(ListPluginSettings, |it, owner| {
    Seen::count(it.execute(owner).await, Vec::len)
});
probe!(GetPluginSettings, |it, owner| Seen::of(
    it.execute(owner, PLUGIN).await
));
probe!(UpdatePluginSettings, |it, owner| {
    let greeting = [("greeting", Json::from("Hi"))].into_iter().collect();
    let change = SettingsChange::of(None, greeting);
    Seen::of(it.execute(owner, PLUGIN, change, 0).await)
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
/// A token with `fields` after its version, file and user, signed without asking the use case that makes
/// such tokens: so it is seen that the one that reads them asks the policy itself (M6-8).
fn token(version: Json, owner: &UserIdentity, fields: &[(&str, Json)]) -> String {
    let of_all = [
        ("v", version),
        ("p", FILE.into()),
        ("u", owner.id.as_str().into()),
    ];
    let payload: JsonObject = of_all.into_iter().chain(fields.iter().cloned()).collect();
    FakeUrlSigner::default().sign(&Json::Object(payload).to_text())
}

/// Long after the time of the fake clock.
const EXPIRES_AT: f64 = 4_294_967_295_000.0;

probe!(ReadRendition, |it, owner| {
    let fields = [
        ("s", 1.into()),
        ("m", Json::Number(from_integer(FakeClock::default().now()))),
        ("g", PLUGIN.into()),
        ("n", "1.0.0".into()),
        ("r", RENDITION.into()),
        ("e", 128.into()),
        ("x", Json::Number(EXPIRES_AT)),
    ];
    let token = token("r2".into(), owner, &fields);
    Seen::of(it.execute(&token, None).await)
});
probe!(ReadContentByCapability, |it, owner| {
    let fields = [("g", PLUGIN.into()), ("e", Json::Number(EXPIRES_AT))];
    let token = token(1.into(), owner, &fields);
    Seen::of(it.execute(&token, &|_| Ok(None)).await)
});
probe!(CreateTextUrl, |it, owner| Seen::of(
    it.execute(owner, PLUGIN, &test_path(FILE)).await
));
probe!(ReadTextLines, |it, owner| {
    let token = text_token(owner);
    Seen::of(
        it.execute(&token, TextEncoding::Utf8, TextAt::Line(2))
            .await,
    )
});
probe!(ReadTextMatches, |it, owner| {
    let query = TextQuery {
        query: "a".to_owned(),
        match_case: false,
        from: None,
        to: None,
        is_back: false,
        limit: None,
    };
    let token = text_token(owner);
    Seen::of(it.execute(&token, TextEncoding::Utf8, query).await)
});

fn text_token(owner: &UserIdentity) -> String {
    let fields = [
        ("g", PLUGIN.into()),
        ("e", Json::Number(EXPIRES_AT)),
        ("k", "text".into()),
    ];
    token(1.into(), owner, &fields)
}
