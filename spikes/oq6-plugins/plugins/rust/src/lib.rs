//! Spike plugin in Rust, compiled to wasm32-unknown-unknown and wrapped as a component.
//! It imports nothing: everything it can do is in its exports.

use std::cell::RefCell;
use std::collections::{BTreeSet, HashMap};

use sha2::{Digest, Sha256};

wit_bindgen::generate!({ path: "../../wit", world: "plugin" });

// Entry, ImageInfo and Operation come from the world-level `use` in the WIT; OpKind does not.
use fdash::spike::types::OpKind;

thread_local! {
    static HASHES: RefCell<HashMap<u32, Sha256>> = RefCell::new(HashMap::new());
    static NEXT: RefCell<u32> = const { RefCell::new(1) };
}

struct Plugin;

fn be32(b: &[u8], at: usize) -> Option<u32> {
    let s = b.get(at..at + 4)?;
    Some(u32::from_be_bytes([s[0], s[1], s[2], s[3]]))
}

fn be16(b: &[u8], at: usize) -> Option<u32> {
    let s = b.get(at..at + 2)?;
    Some(u32::from(u16::from_be_bytes([s[0], s[1]])))
}

fn extension_folder(name: &str) -> String {
    match name.rfind('.') {
        Some(i) if i > 0 && i + 1 < name.len() => name[i + 1..].to_lowercase(),
        _ => "no-extension".to_string(),
    }
}

impl Guest for Plugin {
    fn ping(n: u32) -> u32 {
        n.wrapping_add(1)
    }

    fn hash_begin() -> u32 {
        let id = NEXT.with(|n| {
            let mut n = n.borrow_mut();
            let id = *n;
            *n += 1;
            id
        });
        HASHES.with(|h| h.borrow_mut().insert(id, Sha256::new()));
        id
    }

    fn hash_update(handle: u32, chunk: Vec<u8>) {
        HASHES.with(|h| {
            if let Some(s) = h.borrow_mut().get_mut(&handle) {
                s.update(&chunk);
            }
        });
    }

    fn hash_finish(handle: u32) -> String {
        let digest = HASHES.with(|h| h.borrow_mut().remove(&handle)).map(|s| s.finalize());
        match digest {
            Some(d) => d.iter().map(|b| format!("{b:02x}")).collect(),
            None => String::new(),
        }
    }

    fn image_info(header: Vec<u8>) -> Option<ImageInfo> {
        let b = header.as_slice();
        if b.starts_with(&[0x89, b'P', b'N', b'G', 0x0d, 0x0a, 0x1a, 0x0a]) && b.get(12..16) == Some(b"IHDR") {
            return Some(ImageInfo { format: "png".into(), width: be32(b, 16)?, height: be32(b, 20)? });
        }
        if b.starts_with(&[0xff, 0xd8]) {
            let mut i = 2;
            while i + 9 < b.len() {
                if b[i] != 0xff {
                    return None;
                }
                let marker = b[i + 1];
                let len = be16(b, i + 2)? as usize;
                let sof = (0xc0..=0xcf).contains(&marker) && marker != 0xc4 && marker != 0xc8 && marker != 0xcc;
                if sof {
                    return Some(ImageInfo { format: "jpeg".into(), width: be16(b, i + 7)?, height: be16(b, i + 5)? });
                }
                i += 2 + len;
            }
        }
        None
    }

    fn plan(entries: Vec<Entry>) -> Vec<Operation> {
        let mut folders = BTreeSet::new();
        let mut moves = Vec::with_capacity(entries.len());
        for e in entries.into_iter().filter(|e| !e.is_dir) {
            let folder = extension_folder(&e.name);
            folders.insert(folder.clone());
            moves.push(Operation { kind: OpKind::Move, source: vec![e.name.clone()], target: vec![folder, e.name] });
        }
        let mut ops: Vec<Operation> = folders
            .into_iter()
            .map(|f| Operation { kind: OpKind::Mkdir, source: vec![], target: vec![f] })
            .collect();
        ops.extend(moves);
        ops
    }

    fn plan_json(entries: String) -> String {
        plan_json(&entries)
    }
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct JsonEntry {
    name: String,
    size: u64,
    is_dir: bool,
}

#[derive(serde::Serialize)]
struct JsonOperation<'a> {
    kind: &'a str,
    source: Vec<String>,
    target: Vec<String>,
}

fn plan_json(entries: &str) -> String {
    let parsed: Vec<JsonEntry> = match serde_json::from_str(entries) {
        Ok(v) => v,
        Err(e) => return format!("{{\"error\":{}}}", serde_json::Value::String(e.to_string())),
    };
    let entries = parsed.into_iter().map(|e| Entry { name: e.name, size: e.size, is_dir: e.is_dir }).collect();
    let ops: Vec<JsonOperation> = <Plugin as Guest>::plan(entries)
        .into_iter()
        .map(|o| JsonOperation {
            kind: match o.kind {
                OpKind::Mkdir => "mkdir",
                OpKind::Move => "move",
            },
            source: o.source,
            target: o.target,
        })
        .collect();
    serde_json::to_string(&ops).unwrap_or_default()
}

export!(Plugin);
