//! The two ends of the desktop app's link, `CoreLink` in Node and `CreditedLink` here, between real processes.

use std::process::Command;

use fdash_json::Json;

use super::{FIXTURES, assert_built, example, file};

#[test]
fn the_desktop_app_and_a_rust_core_share_a_link_with_credit() {
    assert_built(&["packages/contracts", "apps/desktop"]);
    let output = Command::new("node")
        .arg(file(&format!("{FIXTURES}/desktop-app.mjs")))
        .arg(example("desktop_peer"))
        .output()
        .expect("node runs");
    let errors = String::from_utf8_lossy(&output.stderr);
    assert!(output.status.success(), "{errors}");
    let seen = String::from_utf8(output.stdout).expect("a text");
    let expected = format!(
        r#"{{"closed":[null],"ready":"1.2.3","texts":[{{"length":{},"intact":true}},"short"],"uploaded":"{}","downloaded":{},"exit":{{"code":0,"signal":null}}}}"#,
        (4 << 20) / 9 * 4,
        24 << 20,
        4 << 20,
    );
    assert_eq!(Json::parse(&seen), Json::parse(&expected), "{errors}");
}
