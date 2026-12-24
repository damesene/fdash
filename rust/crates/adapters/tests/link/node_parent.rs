//! A Rust child of the Node core's launcher, as the Rust worker is under the Node server.

use std::process::Command;

use fdash_json::Json;

use super::{FIXTURES, assert_built, file, rust_peer};

const BYTES: usize = 24 << 20;

#[test]
fn the_node_core_starts_a_rust_child_and_uses_its_link() {
    assert_built(&[
        "packages/contracts",
        "packages/domain",
        "packages/application",
        "packages/core-api",
        "packages/adapters-node",
    ]);
    let output = Command::new("node")
        .arg(file(&format!("{FIXTURES}/node-parent.mjs")))
        .args([rust_peer(), BYTES.to_string()])
        .output()
        .expect("node runs");
    let errors = String::from_utf8_lossy(&output.stderr);
    assert!(output.status.success(), "{errors}");
    let seen = String::from_utf8(output.stdout).expect("a text");
    let expected = format!(
        r#"{{"echo":{{"text":"ž \ud800 \u2028 😀","list":[1.5,0,1e+21,null]}},"received":{{"type":"received","id":1,"bytes":{BYTES},"intact":true}},"sent":{{"bytes":{BYTES},"intact":true}},"last":{{"type":"last"}},"exit":{{"code":0,"signal":null,"reports":1000,"last":{{"type":"last"}}}}}}"#
    );
    assert_eq!(Json::parse(&seen), Json::parse(&expected), "{errors}");
}
