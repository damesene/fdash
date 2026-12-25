//! Today's plugin host under this core's launcher: handshake, calls in both directions, and bytes both
//! ways at once, under Node's permission model.

use bytes::Bytes;
use fdash_application::ports::{ExitStatus, ProcessPermissions, Program};
use fdash_json::Json;
use futures_util::future::join;

use super::{FIXTURES, assert_built, file, number, repository, run, spec, start};

const CHUNK: usize = 1 << 20;
const CHUNKS: usize = 20;

fn host_with_the_mirror_plugin() -> Program {
    assert_built(&["packages/contracts", "apps/plugin-host"]);
    Program::Node {
        entry: file("apps/plugin-host/dist/main.js"),
        runtime_args: vec!["--max-old-space-size=128".to_owned()],
        permissions: Some(ProcessPermissions {
            fs_read: vec![repository().to_str().expect("a readable path").to_owned()],
            ..ProcessPermissions::default()
        }),
    }
}

fn call(id: u32, method: &str, params: &str) -> String {
    let caller = r#"{"userId":"owner","displayName":"Owner"}"#;
    format!(
        r#"{{"jsonrpc":"2.0","id":{id},"method":"{method}","params":{{"call":{{"id":{id},"caller":{caller}}},{params}}}}}"#
    )
}

fn content(index: usize) -> Bytes {
    Bytes::from(vec![u8::try_from(index).expect("few chunks"); CHUNK])
}

#[test]
fn the_plugin_host_answers_and_streams_bytes_both_ways() {
    let mut asked = spec(host_with_the_mirror_plugin());
    let plugin = file(&format!("{FIXTURES}/mirror-plugin"));
    asked.args = vec![
        "--fdash-plugin=mirror".to_owned(),
        format!("--plugin-dir={plugin}"),
        "--plugin-entry=server.js".to_owned(),
    ];
    run(async {
        let mut host = start(&asked);
        host.send(concat!(
            r#"{"jsonrpc":"2.0","id":1,"method":"lifecycle.hello","params":{"hello":{"hostVersion":"0.9.0","#,
            r#""apiVersions":["0.1.0"],"capabilities":["vfs.provider"],"context":"host","pluginId":"mirror"}}}"#
        ));
        let hello = host.message("id", 1).await;
        assert!(hello.get("result").is_some(), "{hello:?}");

        let size = CHUNKS * CHUNK;
        let request = format!(
            r#""request":{{"mount":7,"providerId":"mirror","sourceName":{{"tag":"text","val":"a"}},"sourceSize":{size}}}"#
        );
        host.send(&call(2, "vfs.open", &request));
        let opened = host.message("id", 2).await;
        assert!(opened.get("result").is_some(), "{opened:?}");

        host.send(&call(3, "vfs.read", r#""mount":7,"path":[]"#));
        let source = host.message("method", "source.read").await;
        let mut outgoing = host.started.process.open_stream();
        host.send(&format!(
            r#"{{"jsonrpc":"2.0","id":{},"result":{}}}"#,
            number(&source, "id"),
            outgoing.id()
        ));
        let announced = host.message("method", "$/stream").await;
        let result = host.message("id", 3).await;
        let sending = async move {
            for index in 0..CHUNKS {
                outgoing
                    .write(content(index))
                    .await
                    .expect("the link is open");
            }
            outgoing.end().await.expect("the link is open");
        };
        let receiving = async {
            let mut copy = host.stream().await;
            let id = Json::from(copy.id());
            assert_eq!(result.get("result"), Some(&id));
            let params = announced.get("params").and_then(Json::as_object);
            assert_eq!(params.and_then(|params| params.get("stream")), Some(&id));
            let mut count = 0;
            while let Some(part) = copy.next().await {
                for byte in part.expect("the stream goes on") {
                    assert_eq!(usize::from(byte), count / CHUNK);
                    count += 1;
                }
            }
            assert_eq!(count, size);
        };
        join(sending, receiving).await;

        host.started.process.close();
        // The host always ends itself with a signal; on Windows that is an exit with code 1.
        let ended = host.exit().await;
        let expected = if cfg!(windows) {
            ExitStatus::Code(1)
        } else {
            ExitStatus::Signal("SIGKILL".to_owned())
        };
        assert_eq!(ended, expected);
    });
}
