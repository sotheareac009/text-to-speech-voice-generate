//! Where connected YouTube accounts are kept.
//!
//! One file per account, `<google account id>.json`, inside
//! `<app data>/youtube-accounts/`. Each holds the OAuth credential plus the
//! handful of non-secret facts needed to draw its card.
//!
//! The credential never crosses into the webview: commands return
//! [`AccountView`], which has no token in it. On Unix the file is written
//! `0600`; on Windows it sits under the per-user `%APPDATA%`, which is the
//! same protection every other file this app writes gets. That is a weaker
//! guarantee than the OS keychain, and it is deliberate: it matches what the
//! sibling media-downloader app already does for its uploader accounts, so
//! there is one story to reason about rather than two.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use super::oauth::Credential;

/// A connected account: the secret half and the display half.
#[derive(Serialize, Deserialize, Clone)]
pub struct StoredAccount {
    /// Google's stable id for the person (`sub`). Also the filename stem.
    pub id: String,
    pub name: String,
    pub email: Option<String>,
    pub avatar: Option<String>,
    /// The channel this login uploads to, resolved once when it was added.
    pub channel: Option<String>,
    pub channel_avatar: Option<String>,
    pub added: i64,
    pub credential: Credential,
}

/// The half that is safe to send to React — no token.
#[derive(Serialize, Clone)]
pub struct AccountView {
    pub id: String,
    pub name: String,
    pub email: Option<String>,
    pub avatar: Option<String>,
    pub channel: Option<String>,
    pub channel_avatar: Option<String>,
}

impl From<&StoredAccount> for AccountView {
    fn from(a: &StoredAccount) -> Self {
        AccountView {
            id: a.id.clone(),
            name: a.name.clone(),
            email: a.email.clone(),
            avatar: a.avatar.clone(),
            channel: a.channel.clone(),
            channel_avatar: a.channel_avatar.clone(),
        }
    }
}

pub fn dir(data: &Path) -> PathBuf {
    data.join("youtube-accounts")
}

/// Google ids are digits, but a stray character must never escape the folder
/// or collide with another account's file.
fn stem(id: &str) -> String {
    id.chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
        .collect()
}

fn file(data: &Path, id: &str) -> PathBuf {
    dir(data).join(format!("{}.json", stem(id)))
}

/// Every stored account, newest first. A file that will not parse is skipped
/// rather than failing the whole list — one bad file must not hide the rest.
pub fn list(data: &Path) -> Vec<StoredAccount> {
    let mut out = Vec::new();
    if let Ok(entries) = std::fs::read_dir(dir(data)) {
        for entry in entries.flatten() {
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) != Some("json") {
                continue;
            }
            if let Ok(text) = std::fs::read_to_string(&path) {
                if let Ok(account) = serde_json::from_str::<StoredAccount>(&text) {
                    out.push(account);
                }
            }
        }
    }
    out.sort_by(|a, b| b.added.cmp(&a.added));
    out
}

pub fn load(data: &Path, id: &str) -> Option<StoredAccount> {
    serde_json::from_str(&std::fs::read_to_string(file(data, id)).ok()?).ok()
}

/// Write (or replace) an account. Through a temporary file and a rename, so a
/// crash mid-write cannot leave half a credential behind.
pub fn save(data: &Path, account: &StoredAccount) -> Result<(), String> {
    let folder = dir(data);
    std::fs::create_dir_all(&folder)
        .map_err(|err| format!("Could not make the accounts folder: {err}"))?;
    let blob = serde_json::to_string(account)
        .map_err(|_| "Could not write that account down.".to_string())?;

    let target = file(data, &account.id);
    let temp = target.with_extension("json.part");

    let mut options = std::fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    {
        use std::io::Write;
        let mut handle = options
            .open(&temp)
            .map_err(|err| format!("Could not open the account file: {err}"))?;
        handle
            .write_all(blob.as_bytes())
            .map_err(|err| format!("Could not save the account: {err}"))?;
    }
    std::fs::rename(&temp, &target)
        .map_err(|err| format!("Could not save the account: {err}"))?;
    Ok(())
}

/// Forget an account on this machine. A file that is already gone is not a
/// failure. Google keeps the grant until it is removed at
/// myaccount.google.com, which is why the caller also tries to revoke.
pub fn remove(data: &Path, id: &str) -> Result<(), String> {
    let target = file(data, id);
    if target.exists() {
        std::fs::remove_file(&target)
            .map_err(|err| format!("Could not remove the account: {err}"))?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_stem_cannot_escape_the_folder() {
        assert_eq!(stem("../../etc/passwd"), "______etc_passwd");
        assert_eq!(stem("1078"), "1078");
        // Whatever arrives, the file stays one level inside the folder.
        let path = file(Path::new("/data"), "../../../x");
        assert_eq!(path.parent().unwrap(), dir(Path::new("/data")));
    }

    #[test]
    fn a_view_carries_no_token() {
        let account = StoredAccount {
            id: "1".into(),
            name: "Someone".into(),
            email: None,
            avatar: None,
            channel: Some("A channel".into()),
            channel_avatar: None,
            added: 0,
            credential: Credential {
                access_token: "secret-access".into(),
                refresh_token: Some("secret-refresh".into()),
                expires_at: None,
                scopes: vec![],
            },
        };
        let json = serde_json::to_string(&AccountView::from(&account)).unwrap();
        assert!(!json.contains("secret-access"));
        assert!(!json.contains("secret-refresh"));
    }
}
