//! Build script.
//!
//! Besides Tauri's own codegen, this carries the app's Google OAuth client
//! into the binary. Those two values — a client id and the client "secret"
//! Google issues even for desktop apps — are *application* configuration, not
//! anyone's credential: they say which app is asking, and PKCE is what
//! actually secures the sign-in (RFC 8252 §8.5).
//!
//! They have to be baked in at compile time because a packaged app has no
//! `.env` next to it to read at runtime: the working directory of an app
//! launched from Finder or the Start menu is not the project folder. A real
//! environment variable still wins, so CI can pass them in as secrets without
//! a file existing at all.
//!
//! No `.env`, no variables: nothing is emitted, `option_env!` yields `None`,
//! and the app's Publish panel says plainly that this build cannot sign in to
//! YouTube. That is the right outcome for anyone who clones the repository.

use std::path::{Path, PathBuf};

/// The keys worth carrying. Spelled out rather than "whatever is in .env", so
/// a stray line in that file can never end up compiled into the binary.
const KEYS: &[&str] = &["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"];

fn main() {
    carry_oauth_client();
    tauri_build::build()
}

fn carry_oauth_client() {
    let root = PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").unwrap_or_default());
    // The project root first, then src-tauri, because the project root is
    // where people put a .env.
    let files = [
        root.parent().map(|parent| parent.join(".env")),
        Some(root.join(".env")),
    ];

    for key in KEYS {
        println!("cargo:rerun-if-env-changed={key}");
    }

    let mut from_file: Vec<(String, String)> = Vec::new();
    for file in files.into_iter().flatten() {
        println!("cargo:rerun-if-changed={}", file.display());
        if file.is_file() {
            from_file.extend(read_env(&file));
        }
    }

    for key in KEYS {
        // A real environment variable beats the file, which is what lets CI
        // build from repository secrets.
        let value = std::env::var(key)
            .ok()
            .map(|value| value.trim().to_string())
            .filter(|value| !value.is_empty())
            .or_else(|| {
                from_file
                    .iter()
                    .find(|(name, _)| name == key)
                    .map(|(_, value)| value.clone())
            });

        if let Some(value) = value {
            // SECURITY: printed as a `rustc-env` directive, which cargo reads
            // and does not echo. The value itself is never printed on its own,
            // so it does not land in a build log.
            println!("cargo:rustc-env={key}={value}");
        }
    }
}

/// Read `KEY=value` lines. Deliberately small: comments, blank lines, an
/// optional `export`, and quotes around the value. Anything stranger than that
/// belongs in a real environment variable.
fn read_env(file: &Path) -> Vec<(String, String)> {
    let Ok(text) = std::fs::read_to_string(file) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for line in text.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let line = line.strip_prefix("export ").unwrap_or(line).trim_start();
        let Some((key, value)) = line.split_once('=') else {
            continue;
        };
        let key = key.trim();
        if !KEYS.contains(&key) {
            continue;
        }
        let value = value.trim();
        let value = value
            .strip_prefix('"')
            .and_then(|rest| rest.strip_suffix('"'))
            .or_else(|| {
                value
                    .strip_prefix('\'')
                    .and_then(|rest| rest.strip_suffix('\''))
            })
            .unwrap_or(value)
            .trim();
        if !value.is_empty() {
            out.push((key.to_string(), value.to_string()));
        }
    }
    out
}
