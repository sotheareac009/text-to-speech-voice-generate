//! The keys this app signs in to other services with, as typed in Settings.
//!
//! They say which *app* is asking, not who: the client id and secret that
//! Google and Facebook hand to whoever registers one. Until now the only way
//! to give them was a `.env` read when the app was built, which nobody with a
//! finished app can do anything about.
//!
//! One file, `<app data>/app-keys.json`, written `0600` like the connected
//! accounts. A saved secret is never sent back to the window: [`View`] only
//! says that there is one.
//!
//! What is saved here comes first, then a real environment variable, then
//! what `build.rs` baked in. An id and its secret are always taken from the
//! same place, because one without the other's match is refused.
//!
//! See `youtube/oauth.rs` and `facebook.rs` for what signs in with them.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use serde::{Deserialize, Serialize};

use crate::youtube::store::write_private;

/// One app registered with one service.
#[derive(Serialize, Deserialize, Clone, Default, PartialEq)]
pub struct Client {
    pub id: String,
    pub secret: Option<String>,
    /// Where the service sends the person back to. Google needs none: the
    /// sign-in listens on this machine and says where itself.
    pub redirect: Option<String>,
}

// By hand, so that a stray `{:?}` can never print a secret.
impl std::fmt::Debug for Client {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Client").field("id", &self.id).finish_non_exhaustive()
    }
}

/// What Settings shows. No secret in it.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct View {
    id: String,
    has_secret: bool,
    redirect: String,
    /// "saved" here, "built" into the app or its environment, or "none".
    from: &'static str,
}

#[derive(Serialize)]
pub struct Views {
    google: View,
    facebook: View,
}

static FOLDER: OnceLock<PathBuf> = OnceLock::new();

/// Told once at start, so that whoever needs a key need not carry the app.
pub fn init(data: PathBuf) {
    let _ = FOLDER.set(data);
}

fn folder() -> Result<&'static Path, String> {
    FOLDER
        .get()
        .map(PathBuf::as_path)
        .ok_or_else(|| "Could not find where to keep the keys.".to_string())
}

type Saved = BTreeMap<String, Client>;

fn file(data: &Path) -> PathBuf {
    data.join("app-keys.json")
}

/// `Err` only for a file that is there and cannot be read: saving over that
/// would lose the other service's keys.
fn read(data: &Path) -> Result<Saved, String> {
    match std::fs::read_to_string(file(data)) {
        Ok(text) => serde_json::from_str(&text)
            .map_err(|_| format!("The saved keys cannot be read: {}", file(data).display())),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(Saved::new()),
        Err(err) => Err(format!("The saved keys cannot be read: {err}")),
    }
}

fn write(data: &Path, saved: &Saved) -> Result<(), String> {
    std::fs::create_dir_all(data).map_err(|err| format!("Could not save the keys: {err}"))?;
    let blob = serde_json::to_string_pretty(saved).map_err(|_| "Could not save the keys.".to_string())?;
    write_private(&file(data), &blob).map_err(|err| format!("Could not save the keys: {err}"))
}

/// Not saved in Settings: from the environment, or from the build.
fn built(service: &str) -> Option<Client> {
    let full = |value: Option<String>| value.map(|v| v.trim().to_string()).filter(|v| !v.is_empty());
    let var = |key: &str| full(std::env::var(key).ok());
    let baked = |value: Option<&str>| full(value.map(str::to_string));
    match service {
        "google" => match var("GOOGLE_CLIENT_ID") {
            Some(id) => Some(Client {
                id,
                secret: var("GOOGLE_CLIENT_SECRET").or_else(|| baked(option_env!("GOOGLE_CLIENT_SECRET"))),
                redirect: None,
            }),
            None => Some(Client {
                id: baked(option_env!("GOOGLE_CLIENT_ID"))?,
                secret: baked(option_env!("GOOGLE_CLIENT_SECRET")),
                redirect: None,
            }),
        },
        "facebook" => Some(Client {
            id: var("FACEBOOK_CLIENT_ID")?,
            secret: var("FACEBOOK_CLIENT_SECRET"),
            redirect: var("FACEBOOK_REDIRECT_URI"),
        }),
        _ => None,
    }
}

/// The app to sign in to this service as, if there is one.
pub fn client(service: &str) -> Option<Client> {
    let saved = folder().ok().and_then(|data| read(data).ok());
    saved.and_then(|mut all| all.remove(service)).or_else(|| built(service))
}

fn view(saved: &Saved, service: &str) -> View {
    let (one, from) = match (saved.get(service), built(service)) {
        (Some(one), _) => (one.clone(), "saved"),
        (None, Some(one)) => (one, "built"),
        (None, None) => (Client::default(), "none"),
    };
    View {
        has_secret: one.secret.is_some(),
        id: one.id,
        redirect: one.redirect.unwrap_or_default(),
        from,
    }
}

fn views(saved: &Saved) -> Views {
    Views { google: view(saved, "google"), facebook: view(saved, "facebook") }
}

/// What was typed, checked. The usual mistake is the wrong value in the wrong
/// box, and each service only says "invalid client" about it much later.
fn checked(service: &str, id: &str, secret: &str, redirect: &str, was: Option<Client>) -> Result<Client, String> {
    let (id, secret, redirect) = (id.trim(), secret.trim(), redirect.trim());
    if id.is_empty() {
        return Err("Paste the client ID first.".into());
    }
    if [id, secret, redirect].iter().any(|one| one.chars().any(char::is_whitespace)) {
        return Err("There is a space or a new line inside one of these. Copy it again.".into());
    }
    match service {
        "google" if !id.ends_with(".apps.googleusercontent.com") => {
            return Err("A Google client ID ends with .apps.googleusercontent.com.".into());
        }
        "facebook" if !id.chars().all(|c| c.is_ascii_digit()) => {
            return Err("A Facebook client ID (App ID) is only numbers.".into());
        }
        "google" | "facebook" => {}
        _ => return Err("There is no such service.".into()),
    }
    // Left empty: the one already kept, but only for the same app.
    let secret = if secret.is_empty() {
        was.filter(|one| one.id == id)
            .and_then(|one| one.secret)
            .ok_or_else(|| "Paste the client secret that belongs to this ID.".to_string())?
    } else {
        secret.to_string()
    };
    let redirect = if service == "google" || redirect.is_empty() {
        None
    } else {
        let url = url::Url::parse(redirect)
            .map_err(|_| "The redirect address must be a full address, starting with https://".to_string())?;
        let here = matches!(url.host_str(), Some("localhost" | "127.0.0.1"));
        if !(url.scheme() == "https" || (url.scheme() == "http" && here)) {
            return Err("The redirect address must start with https:// (http:// only works for localhost).".into());
        }
        // As typed: Facebook compares it letter for letter.
        Some(redirect.to_string())
    };
    Ok(Client { id: id.to_string(), secret: Some(secret), redirect })
}

fn keep(data: &Path, service: &str, id: &str, secret: &str, redirect: &str) -> Result<Views, String> {
    let mut saved = read(data)?;
    let was = saved.get(service).cloned().or_else(|| built(service));
    saved.insert(service.to_string(), checked(service, id, secret, redirect, was)?);
    write(data, &saved)?;
    Ok(views(&saved))
}

fn forget(data: &Path, service: &str) -> Result<Views, String> {
    let mut saved = read(data)?;
    if saved.remove(service).is_some() {
        write(data, &saved)?;
    }
    Ok(views(&saved))
}

/* ── commands ────────────────────────────────────────────────────────────── */

#[tauri::command]
pub fn app_keys() -> Result<Views, String> {
    Ok(views(&read(folder()?)?))
}

/// An empty secret keeps the one there is.
#[tauri::command]
pub fn save_app_keys(service: String, id: String, secret: String, redirect: String) -> Result<Views, String> {
    keep(folder()?, &service, &id, &secret, &redirect)
}

#[tauri::command]
pub fn forget_app_keys(service: String) -> Result<Views, String> {
    forget(folder()?, &service)
}

#[cfg(test)]
mod tests {
    use super::*;

    const GOOGLE: &str = "12-ab.apps.googleusercontent.com";

    fn place(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("throughline-keys-{}-{name}", std::process::id()));
        let _ = std::fs::remove_file(file(&dir));
        dir
    }

    #[test]
    fn what_is_saved_comes_back_without_its_secret() {
        let dir = place("round");
        let shown = keep(&dir, "facebook", " 123 ", "shh-1", "https://a.example/cb").unwrap();
        let json = serde_json::to_string(&shown).unwrap();
        assert!(!json.contains("shh-1"), "{json}");
        assert!(json.contains("\"hasSecret\":true") && json.contains("\"from\":\"saved\""), "{json}");
        let kept = read(&dir).unwrap().remove("facebook").unwrap();
        assert_eq!((kept.id.as_str(), kept.secret.as_deref()), ("123", Some("shh-1")));
        assert!(!format!("{kept:?}").contains("shh-1"));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(file(&dir)).unwrap().permissions().mode() & 0o777, 0o600);
        }
    }

    #[test]
    fn an_empty_secret_keeps_the_old_one_only_for_the_same_app() {
        let dir = place("same");
        keep(&dir, "facebook", "123", "shh", "").unwrap();
        keep(&dir, "facebook", "123", "", "http://localhost:3000/cb").unwrap();
        assert_eq!(read(&dir).unwrap()["facebook"].secret.as_deref(), Some("shh"));
        assert!(keep(&dir, "facebook", "456", "", "").is_err());
        assert_eq!(read(&dir).unwrap()["facebook"].id, "123");
    }

    #[test]
    fn one_service_does_not_touch_the_other() {
        let dir = place("both");
        keep(&dir, "google", GOOGLE, "g", "").unwrap();
        keep(&dir, "facebook", "123", "f", "").unwrap();
        forget(&dir, "facebook").unwrap();
        let left = read(&dir).unwrap();
        assert_eq!(left["google"].secret.as_deref(), Some("g"));
        assert!(!left.contains_key("facebook"));
    }

    #[test]
    fn a_value_in_the_wrong_box_is_caught() {
        for (service, id, secret, redirect) in [
            ("google", "GOCSPX-abc", "x", ""),
            ("google", "", "x", ""),
            ("facebook", "12ab", "x", ""),
            ("facebook", "123", "x y", ""),
            ("facebook", "123", "x", "example.com/cb"),
            ("facebook", "123", "x", "http://example.com/cb"),
            ("myspace", "123", "x", ""),
        ] {
            assert!(checked(service, id, secret, redirect, None).is_err(), "{service} {id} {redirect}");
        }
    }

    #[test]
    fn a_file_that_cannot_be_read_is_not_written_over() {
        let dir = place("broken");
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(file(&dir), "{half").unwrap();
        assert!(keep(&dir, "facebook", "123", "x", "").is_err());
        assert_eq!(std::fs::read_to_string(file(&dir)).unwrap(), "{half");
    }
}
