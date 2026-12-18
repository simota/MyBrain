use std::collections::BTreeSet;

const MODULES: [&str; 5] = ["auth", "db", "events", "mcp", "models"];

const ALLOWED: [(&str, &[&str]); 5] = [
    ("models", &[]),
    ("auth", &[]),
    ("events", &[]),
    ("db", &["models"]),
    ("mcp", &["auth", "db", "events", "models", "crate root"]),
];

fn source(module: &str) -> String {
    let path = format!("{}/src/{module}.rs", env!("CARGO_MANIFEST_DIR"));
    let text = std::fs::read_to_string(&path).unwrap_or_else(|error| panic!("{path}: {error}"));
    match text.find("#[cfg(test)]") {
        Some(end) => text[..end].to_string(),
        None => text,
    }
}

fn is_ident(byte: u8) -> bool {
    byte.is_ascii_alphanumeric() || byte == b'_'
}

fn dependencies(module: &str, text: &str) -> BTreeSet<String> {
    let bytes = text.as_bytes();
    let mut found = BTreeSet::new();
    for other in MODULES.iter().filter(|other| **other != module) {
        let needle = format!("{other}::");
        let mut start = 0;
        while let Some(offset) = text[start..].find(&needle) {
            let at = start + offset;
            if at == 0 || !is_ident(bytes[at - 1]) {
                found.insert((*other).to_string());
            }
            start = at + needle.len();
        }
    }
    let mut start = 0;
    while let Some(offset) = text[start..].find("crate::") {
        let at = start + offset + "crate::".len();
        let rest = &text[at..];
        if let Some(group) = rest.strip_prefix('{') {
            let group = &group[..group.find('}').unwrap_or(group.len())];
            for name in group
                .split(',')
                .map(|item| item.trim().split("::").next().unwrap_or(""))
            {
                found.insert(if MODULES.contains(&name) {
                    name.to_string()
                } else {
                    "crate root".to_string()
                });
            }
        } else {
            let name: String = rest
                .bytes()
                .take_while(|byte| is_ident(*byte))
                .map(char::from)
                .collect();
            if !MODULES.contains(&name.as_str()) {
                found.insert("crate root".to_string());
            }
        }
        start = at;
    }
    for prefix in ["super::", "use super"] {
        if text.contains(prefix) {
            found.insert("crate root".to_string());
        }
    }
    found.remove(module);
    found
}

#[test]
fn modules_only_depend_downwards() {
    for (module, allowed) in ALLOWED {
        let used = dependencies(module, &source(module));
        let extra: Vec<_> = used
            .iter()
            .filter(|name| !allowed.contains(&name.as_str()))
            .collect();
        assert!(
            extra.is_empty(),
            "src/{module}.rs depends on {extra:?}, but may only use {allowed:?}"
        );
    }
}

#[test]
fn the_scan_sees_each_kind_of_reference() {
    let text = "use crate::{models::A, db};\nfn f() { auth::x(); crate::helper(); }\n";
    let used = dependencies("mcp", text);
    let expected: BTreeSet<String> = ["auth", "crate root", "db", "models"]
        .iter()
        .map(|name| name.to_string())
        .collect();
    assert_eq!(used, expected);
}
