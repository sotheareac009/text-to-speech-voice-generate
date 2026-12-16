//! Publishing a finished video straight to YouTube.
//!
//! The shape of it: sign in to Google once in a real browser, and the
//! credential stays on this side of the window for good. The webview asks for
//! an upload by account id and file path; it never holds a token, and nothing
//! it sends can name a file the app is not willing to upload.
//!
//! Only YouTube. Facebook and TikTok both need an app review before they will
//! let an unaudited app post anything, which makes them a project rather than
//! a button; Google lets a person upload to their own channel on the strength
//! of their own sign-in.
//!
//! * [`oauth`] — the sign-in, PKCE and the loopback redirect
//! * [`api`] — `channels.list` and the resumable upload
//! * [`store`] — where connected accounts are kept

pub mod api;
pub mod oauth;
pub mod store;

use std::path::PathBuf;
use std::sync::OnceLock;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

use store::AccountView;

/// What the Publish panel needs to draw itself in one call.
#[derive(Serialize)]
pub struct Desk {
    /// False when this build has no Google client id, so the panel can explain
    /// itself instead of offering a Connect button that cannot work.
    pub configured: bool,
    pub accounts: Vec<AccountView>,
}

/// Where an upload ended up.
///
/// Named the way the window reads it: every other field here is one word, so
/// the rename only matters for `publish_at`, which the page knows as
/// `publishAt`.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Posted {
    pub id: String,
    /// The ordinary watch address. YouTube redirects it to the Shorts player
    /// by itself once it decides a video is a Short, so this is the link that
    /// always works.
    pub url: String,
    /// Who can see it, as YouTube reports it back rather than as it was asked.
    /// The two differ while the Google project has not passed YouTube's API
    /// audit, and the interface says so rather than letting someone believe a
    /// video went out publicly when it did not.
    pub privacy: String,
    /// When YouTube will make it public, when it was scheduled — the ISO 8601
    /// time that was actually sent, not the one asked for, so the row says
    /// what the schedule really is. `None` for an ordinary upload.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub publish_at: Option<String>,
}

/// Progress, sent as the bytes go up.
#[derive(Clone, Serialize)]
struct Climb {
    /// Which video this is about — whatever the caller passed as `tag`, so a
    /// page showing a batch can tell its rows apart.
    tag: String,
    sent: u64,
    total: u64,
}

/// Only one sign-in at a time.
///
/// Two flows at once would race over the browser and over which callback
/// belongs to which, so the second click is told to wait rather than quietly
/// breaking the first.
fn flow() -> &'static tokio::sync::Mutex<()> {
    static FLOW: OnceLock<tokio::sync::Mutex<()>> = OnceLock::new();
    FLOW.get_or_init(|| tokio::sync::Mutex::new(()))
}

/// Connected accounts live under the per-user app data directory in both a
/// development and an installed build — deliberately *not* beside the
/// generated clips, which in development is a folder inside the repository.
fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_data_dir()
        .map_err(|err| format!("Could not find where to keep the account: {err}"))
}

/// The video formats this app is willing to hand to YouTube.
///
/// The path arrives from the webview, which got it from the shorts engine. It
/// is checked rather than trusted: whatever else a wrong or tampered path
/// might name, it cannot make the app upload something that is not a video
/// file that exists.
fn checked_video(path: &str) -> Result<PathBuf, String> {
    let file = PathBuf::from(path);
    let extension = file
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .unwrap_or_default();
    if !matches!(extension.as_str(), "mp4" | "mov" | "webm" | "mkv" | "m4v") {
        return Err("Only a finished video can be uploaded to YouTube.".into());
    }
    if !file.is_file() {
        return Err("That video is no longer on disk — render it again.".into());
    }
    Ok(file)
}

/* ── commands ────────────────────────────────────────────────────────────── */

/// Which accounts are connected, and whether signing in is possible at all.
#[tauri::command]
pub async fn youtube_desk(app: AppHandle) -> Desk {
    let accounts = match data_dir(&app) {
        Ok(dir) => store::list(&dir).iter().map(AccountView::from).collect(),
        Err(_) => Vec::new(),
    };
    Desk {
        configured: oauth::configured(),
        accounts,
    }
}

/// Sign in to a Google account and keep it as somewhere to publish.
///
/// Google's account chooser is shown every time, so a second channel can be
/// added without signing the first one out.
#[tauri::command]
pub async fn youtube_connect(app: AppHandle) -> Result<AccountView, String> {
    let Ok(_busy) = flow().try_lock() else {
        return Err("A sign-in is already open — finish that one first.".into());
    };

    let (credential, profile) = oauth::connect(&app).await?;

    // Which channel this login posts to, resolved once so the card can say it.
    // No channel is not fatal here: the account is still usable, and the
    // upload itself will say so plainly if there is nowhere to put a video.
    let (channel, channel_avatar) = match api::my_channels(&credential.access_token).await {
        Ok(found) => match found.into_iter().next() {
            Some(one) => (Some(one.title), one.avatar),
            None => (None, None),
        },
        Err(_) => (None, None),
    };

    let account = store::StoredAccount {
        id: profile.id,
        name: profile.name,
        email: profile.email,
        avatar: profile.avatar,
        channel,
        channel_avatar,
        added: oauth::now_unix(),
        credential,
    };
    store::save(&data_dir(&app)?, &account)?;
    Ok(AccountView::from(&account))
}

/// Forget an account on this machine, and ask Google to drop the grant too.
///
/// The local half happens whatever Google says, so a network problem can never
/// leave someone unable to disconnect.
#[tauri::command]
pub async fn youtube_forget(app: AppHandle, account_id: String) -> Result<(), String> {
    let dir = data_dir(&app)?;
    if let Some(account) = store::load(&dir, &account_id) {
        oauth::revoke(&account.credential).await;
    }
    store::remove(&dir, &account_id)
}

/// Put a finished video on one connected account's channel.
///
/// The token is renewed first when it has expired, and the renewed one is
/// written back so the next upload in a batch does not renew again.
///
/// `made_for_kids` answers YouTube's "Is this video made for kids?", and
/// `made_with_ai` its altered-or-synthetic-content disclosure.
///
/// `publish_at` is epoch milliseconds: given, the video goes up private and
/// YouTube makes it public at that moment, and `privacy` is ignored because
/// YouTube only honours a publish time on a private video. The time is
/// checked against the clock before anything is uploaded — one already past
/// would publish the video immediately, which is the opposite of scheduling.
#[tauri::command]
pub async fn youtube_upload(
    app: AppHandle,
    account_id: String,
    file_path: String,
    title: String,
    description: String,
    privacy: String,
    made_for_kids: bool,
    made_with_ai: bool,
    publish_at: Option<f64>,
    tag: Option<String>,
) -> Result<Posted, String> {
    let file = checked_video(&file_path)?;
    // Before the token, before the file goes anywhere: a bad time should cost
    // nothing. JSON has no integers, so it arrives as a double.
    let release = match publish_at {
        Some(millis) => api::release_at(millis as i64, api::now_millis())?,
        None => api::Release::Now(api::Privacy::parse(&privacy)),
    };
    let dir = data_dir(&app)?;
    let mut account = store::load(&dir, &account_id)
        .ok_or_else(|| "That YouTube account is not connected any more.".to_string())?;

    if account.credential.is_expired() {
        let fresh = oauth::refresh(&account.credential).await?;
        account.credential = fresh;
        // Best effort: an upload must not fail because the renewed token could
        // not be filed, it just means renewing again next time.
        let _ = store::save(&dir, &account);
    }

    let tag = tag.unwrap_or_else(|| {
        file.file_name()
            .and_then(|name| name.to_str())
            .unwrap_or_default()
            .to_string()
    });
    let handle = app.clone();
    let told = move |sent: u64, total: u64| {
        let _ = handle.emit(
            "youtube://progress",
            Climb { tag: tag.clone(), sent, total },
        );
    };

    let published = api::upload(
        &account.credential.access_token,
        &file,
        &title,
        &description,
        &release,
        api::Declared { kids: made_for_kids, ai: made_with_ai },
        &told,
    )
    .await?;

    Ok(Posted {
        url: format!("https://www.youtube.com/watch?v={}", published.id),
        id: published.id,
        privacy: published.privacy,
        // Echoed back so the finished row can say "goes public on …" rather
        // than "published as private", which is true and useless.
        publish_at: match &release {
            api::Release::At(when) => Some(when.clone()),
            api::Release::Now(_) => None,
        },
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The window reads `posted.publishAt` to say when a video turns public.
    /// Rust spells the field `publish_at`, so the name only matches because
    /// of a serde rename — and a silent rename back would leave every
    /// scheduled row saying nothing at all.
    #[test]
    fn the_schedule_reaches_the_window_under_the_name_it_reads() {
        let scheduled = Posted {
            id: "abc".into(),
            url: "https://youtu.be/abc".into(),
            privacy: "private".into(),
            publish_at: Some("2026-12-16T09:00:00Z".into()),
        };
        let json = serde_json::to_string(&scheduled).unwrap();
        assert!(json.contains("\"publishAt\":\"2026-12-16T09:00:00Z\""), "{json}");
        assert!(!json.contains("publish_at"), "{json}");

        // An ordinary upload carries no time at all, so `posted.publishAt`
        // is undefined in the window and the row says "Published".
        let now = Posted {
            id: "abc".into(),
            url: "https://youtu.be/abc".into(),
            privacy: "public".into(),
            publish_at: None,
        };
        assert!(!serde_json::to_string(&now).unwrap().contains("publish"));
    }

    #[test]
    fn only_a_video_file_that_exists_can_be_uploaded() {
        // Not a video at all.
        assert!(checked_video("/etc/passwd").is_err());
        assert!(checked_video("/tmp/notes.txt").is_err());
        assert!(checked_video("").is_err());
        // The right extension, but nothing there.
        assert!(checked_video("/tmp/does-not-exist-9f3a.mp4").is_err());

        // A real file with an accepted extension goes through.
        let dir = std::env::temp_dir().join("voice-studio-youtube-test");
        std::fs::create_dir_all(&dir).unwrap();
        let film = dir.join("clip.mp4");
        std::fs::write(&film, b"not really a film").unwrap();
        assert_eq!(checked_video(film.to_str().unwrap()).unwrap(), film);
        let _ = std::fs::remove_file(&film);
    }

    /// The failure this guards against is a path check that only looks at the
    /// end of the string: `.mp4.txt` must not pass for `.mp4`.
    #[test]
    fn the_extension_is_the_real_extension() {
        let dir = std::env::temp_dir().join("voice-studio-youtube-test");
        std::fs::create_dir_all(&dir).unwrap();
        let fake = dir.join("clip.mp4.txt");
        std::fs::write(&fake, b"x").unwrap();
        assert!(checked_video(fake.to_str().unwrap()).is_err());
        let _ = std::fs::remove_file(&fake);
    }

    #[test]
    fn a_desk_with_no_client_id_says_so_rather_than_pretending() {
        // `configured` is read from the build, so this only pins the shape:
        // the field exists and the interface can branch on it.
        let desk = Desk { configured: false, accounts: vec![] };
        let json = serde_json::to_string(&desk).unwrap();
        assert!(json.contains("\"configured\":false"));
        assert!(json.contains("\"accounts\":[]"));
    }

    #[test]
    fn the_link_handed_back_is_a_watch_address() {
        let posted = Posted {
            id: "abc123".into(),
            url: format!("https://www.youtube.com/watch?v={}", "abc123"),
            privacy: "private".into(),
            publish_at: None,
        };
        assert_eq!(posted.url, "https://www.youtube.com/watch?v=abc123");
        // An ordinary upload says nothing about a schedule rather than
        // sending a null the page would have to know to ignore.
        assert!(!serde_json::to_string(&posted).unwrap().contains("publishAt"));
    }
}
