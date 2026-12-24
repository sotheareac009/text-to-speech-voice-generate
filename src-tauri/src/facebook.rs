//! Facebook: signing in, and the Pages a person looks after.
//!
//! One Facebook app is enough for any number of Pages. The person signs in
//! once per Facebook *account*, ticks the Pages this app may use, and
//! `/me/accounts` lists them. A video is posted with the Page's own token,
//! which is asked for at that moment and kept nowhere.
//!
//! The sign-in is the one in `youtube/oauth.rs` with one difference: Facebook
//! does not send anybody back to a port it was not told about, so the address
//! in Settings is a small web page that passes the answer on to this machine,
//! at [`RELAY_PORT`]. An address on this machine itself also works.
//!
//! The tokens stay on this side. The window gets names and pictures.

use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};
use tokio::net::TcpListener;
use tokio::sync::{Mutex, Notify};
use url::Url;

use crate::keys::{self, Client};
use crate::youtube::oauth::{self, http, now_unix};
use crate::youtube::checked_video;
use crate::youtube::store::write_private;

const VERSION: &str = "v24.0";
/// Where the web page passes the answer on to. The number is in the page too.
const RELAY_PORT: u16 = 8721;

/// `pages_manage_posts` is for publishing, the others for the list of Pages.
const SCOPES: &[&str] = &["public_profile", "pages_show_list", "pages_read_engagement", "pages_manage_posts"];

#[derive(Serialize, Deserialize, Clone, PartialEq, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Page {
    id: String,
    name: String,
    category: Option<String>,
    picture: Option<String>,
    /// Whether this account may post to it, as Facebook says it.
    can_post: bool,
}

/// A Facebook account somebody signed in with, as kept on disk.
#[derive(Serialize, Deserialize, Clone)]
struct Account {
    id: String,
    name: String,
    picture: Option<String>,
    added: i64,
    token: String,
    /// The Pages as last seen, to show before Facebook has answered.
    pages: Vec<Page>,
}

/// The same without the token.
#[derive(Serialize)]
pub struct AccountView {
    id: String,
    name: String,
    picture: Option<String>,
    pages: Vec<Page>,
}

impl From<Account> for AccountView {
    fn from(a: Account) -> Self {
        AccountView { id: a.id, name: a.name, picture: a.picture, pages: a.pages }
    }
}

#[derive(Serialize)]
pub struct Desk {
    /// Says to the window that `draft` is understood here. An app that did not
    /// know it would leave it out and post for everybody to see.
    drafts: bool,
    configured: bool,
    accounts: Vec<AccountView>,
}

/* ── where accounts are kept ─────────────────────────────────────────────── */

fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_data_dir().map_err(|err| format!("Could not find where to keep the account: {err}"))
}

fn file(data: &Path, id: &str) -> Result<PathBuf, String> {
    // It becomes a file name, and the window can send anything.
    if id.is_empty() || !id.chars().all(|c| c.is_ascii_digit()) {
        return Err("That is not a Facebook account.".into());
    }
    Ok(data.join("facebook-accounts").join(format!("{id}.json")))
}

fn load(data: &Path, id: &str) -> Result<Account, String> {
    std::fs::read_to_string(file(data, id)?)
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .ok_or_else(|| "That Facebook account is not connected any more.".to_string())
}

fn save(data: &Path, account: &Account) -> Result<(), String> {
    let target = file(data, &account.id)?;
    let failed = |err: std::io::Error| format!("Could not save the account: {err}");
    std::fs::create_dir_all(data.join("facebook-accounts")).map_err(failed)?;
    let text = serde_json::to_string(account).map_err(|_| "Could not save the account.".to_string())?;
    write_private(&target, &text).map_err(failed)
}

/// Oldest first, so that a new one lands at the end and nothing moves.
fn list(data: &Path) -> Vec<Account> {
    let Ok(entries) = std::fs::read_dir(data.join("facebook-accounts")) else {
        return Vec::new();
    };
    let mut all: Vec<Account> = entries
        .flatten()
        .filter(|one| one.path().extension().is_some_and(|e| e == "json"))
        .filter_map(|one| serde_json::from_str(&std::fs::read_to_string(one.path()).ok()?).ok())
        .collect();
    all.sort_by_key(|one| one.added);
    all
}

/* ── talking to Facebook ─────────────────────────────────────────────────── */

fn graph(path: &str) -> String {
    format!("https://graph.facebook.com/{VERSION}/{path}")
}

/// What Facebook says went wrong, in words for a person.
fn problem(status: u16, body: &str) -> String {
    #[derive(Deserialize)]
    struct Body {
        error: Said,
    }
    #[derive(Deserialize)]
    struct Said {
        #[serde(default)]
        message: String,
        #[serde(default)]
        code: i64,
    }
    let Ok(Body { error }) = serde_json::from_str::<Body>(body) else {
        return format!("Facebook answered with an error (HTTP {status}).");
    };
    match error.code {
        190 => "Facebook has ended this sign-in. Connect this account again.".into(),
        4 | 17 | 32 | 613 => "Facebook says there were too many requests. Wait a while, then try again.".into(),
        _ => {
            let said: String = error.message.chars().filter(|c| !c.is_control()).take(240).collect();
            format!("Facebook says: {said}")
        }
    }
}

/// Send one request and read the answer.
async fn ask<T: serde::de::DeserializeOwned>(request: reqwest::RequestBuilder) -> Result<T, String> {
    // reqwest's own words carry the whole address, and a code can be in it.
    let offline = |_| "Could not reach Facebook. Check the internet connection.".to_string();
    let response = request.send().await.map_err(offline)?;
    let status = response.status();
    let body = response.text().await.map_err(offline)?;
    if !status.is_success() {
        return Err(problem(status.as_u16(), &body));
    }
    serde_json::from_str(&body).map_err(|_| "Facebook answered with something this app could not read.".into())
}

#[derive(Deserialize)]
struct Token {
    access_token: String,
}

#[derive(Deserialize)]
struct Picture {
    data: PictureData,
}
#[derive(Deserialize)]
struct PictureData {
    url: Option<String>,
}

#[derive(Deserialize)]
struct Me {
    id: String,
    name: Option<String>,
    picture: Option<Picture>,
}

#[derive(Deserialize)]
struct Permissions {
    data: Vec<Permission>,
}
#[derive(Deserialize)]
struct Permission {
    permission: String,
    status: String,
}

impl Permissions {
    fn has(&self, name: &str) -> bool {
        self.data.iter().any(|one| one.permission == name && one.status == "granted")
    }
}

#[derive(Deserialize)]
struct PageList {
    data: Vec<PageRow>,
    paging: Option<Paging>,
}
#[derive(Deserialize)]
struct PageRow {
    id: String,
    name: String,
    category: Option<String>,
    picture: Option<Picture>,
    #[serde(default)]
    tasks: Vec<String>,
}
#[derive(Deserialize)]
struct Paging {
    cursors: Option<Cursors>,
    /// Only there when there is more.
    next: Option<String>,
}
#[derive(Deserialize)]
struct Cursors {
    after: Option<String>,
}

impl PageList {
    fn more(&self) -> Option<String> {
        let paging = self.paging.as_ref()?;
        paging.next.as_ref()?;
        paging.cursors.as_ref()?.after.clone()
    }
}

impl PageRow {
    fn page(self, posting: bool) -> Page {
        Page {
            can_post: posting && self.tasks.iter().any(|one| one == "CREATE_CONTENT"),
            id: self.id,
            name: self.name,
            category: self.category,
            picture: self.picture.and_then(|one| one.data.url),
        }
    }
}

/// Every Page this sign-in reaches.
async fn pages_of(token: &str) -> Result<Vec<Page>, String> {
    let allowed: Permissions = ask(http().get(graph("me/permissions")).bearer_auth(token)).await?;
    if !allowed.has("pages_show_list") {
        return Err("This sign-in did not let the app see your Pages. Connect again and allow the Pages.".into());
    }
    let posting = allowed.has("pages_manage_posts");
    let mut out = Vec::new();
    let mut after = String::new();
    // An end, whatever Facebook answers.
    for _ in 0..50 {
        let mut query = vec![("fields", "id,name,category,tasks,picture.width(96).height(96){url}"), ("limit", "100")];
        if !after.is_empty() {
            query.push(("after", &after));
        }
        let got: PageList = ask(http().get(graph("me/accounts")).query(&query).bearer_auth(token)).await?;
        let more = got.more();
        out.extend(got.data.into_iter().map(|one| one.page(posting)));
        match more {
            Some(next) if next != after => after = next,
            _ => break,
        }
    }
    Ok(out)
}

/* ── publishing ──────────────────────────────────────────────────────────── */

/// Where a video ended up.
#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Posted {
    id: String,
    /// Absent until Facebook has given it one.
    url: Option<String>,
    /// "done", "processing" when Facebook has it and is still working on it,
    /// or "unsure" when it never said whether it took it.
    state: &'static str,
    /// Said beside "unsure".
    why: Option<String>,
}

#[derive(Deserialize)]
struct Begun {
    video_id: String,
    upload_session_id: String,
    start_offset: String,
    end_offset: String,
}
/// Which bytes Facebook wants next. The same number twice: it has them all.
#[derive(Deserialize)]
struct Wants {
    start_offset: String,
    end_offset: String,
}
#[derive(Deserialize)]
struct Finished {
    success: bool,
}

#[derive(Deserialize)]
struct VideoState {
    status: Option<VideoStatus>,
    permalink_url: Option<String>,
}
#[derive(Deserialize)]
struct VideoStatus {
    video_status: Option<String>,
}

/// Facebook gives the address without its own name in front.
fn whole(address: &str) -> String {
    if address.starts_with('/') {
        format!("https://www.facebook.com{address}")
    } else {
        address.to_string()
    }
}

/// The moment to publish at, in the seconds Facebook wants. One too close
/// would be refused after the whole video had gone up.
fn goes_at(millis: Option<f64>, now: i64) -> Result<Option<i64>, String> {
    let Some(millis) = millis else { return Ok(None) };
    let at = (millis / 1000.0) as i64;
    if at < now + 11 * 60 {
        return Err("Facebook needs a time at least 10 minutes ahead, with the upload done by then.".into());
    }
    Ok(Some(at))
}

/// What is said about the video, to finish its upload with.
fn details(session: &str, title: &str, caption: &str, at: Option<i64>, draft: bool) -> Vec<(&'static str, String)> {
    let mut out = vec![
        ("upload_phase", "finish".to_string()),
        ("upload_session_id", session.to_string()),
        ("title", title.trim().chars().take(100).collect()),
        ("description", caption.trim().to_string()),
        ("published", (at.is_none() && !draft).to_string()),
    ];
    if let Some(at) = at {
        out.push(("scheduled_publish_time", at.to_string()));
    } else if draft {
        out.push(("unpublished_content_type", "DRAFT".to_string()));
    }
    out
}

/// One that waits for a large piece to go up, or for Facebook to take a film in.
fn patient() -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .https_only(true)
        .connect_timeout(Duration::from_secs(20))
        .timeout(Duration::from_secs(10 * 60))
        .user_agent(concat!("Throughline/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|_| "Could not start the upload.".to_string())
}

/// One piece of the file, as the web form Facebook takes it in.
fn piece(border: &str, session: &str, from: u64, bytes: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(bytes.len() + 700);
    let start = from.to_string();
    for (name, value) in [("upload_phase", "transfer"), ("upload_session_id", session), ("start_offset", &start)] {
        out.extend_from_slice(
            format!("--{border}\r\nContent-Disposition: form-data; name=\"{name}\"\r\n\r\n{value}\r\n").as_bytes(),
        );
    }
    // Not the real file name: Facebook has no use for it.
    out.extend_from_slice(
        format!(
            "--{border}\r\nContent-Disposition: form-data; name=\"video_file_chunk\"; filename=\"video.mp4\"\r\n\
             Content-Type: application/octet-stream\r\n\r\n"
        )
        .as_bytes(),
    );
    out.extend_from_slice(bytes);
    out.extend_from_slice(format!("\r\n--{border}--\r\n").as_bytes());
    out
}

/// The next bytes to send, or `None` when there are none left. Checked,
/// because a wrong answer here would go round for ever.
fn next(wants: &Wants, at: Option<u64>, total: u64) -> Result<Option<(u64, u64)>, String> {
    let odd = || "Facebook lost count of the upload. Nothing was posted. Try again.".to_string();
    let from: u64 = wants.start_offset.parse().map_err(|_| odd())?;
    let to: u64 = wants.end_offset.parse().map_err(|_| odd())?;
    if from == to {
        return if from == total { Ok(None) } else { Err(odd()) };
    }
    if from > to || to > total || to - from > MOST_AT_ONCE || at.is_some_and(|before| from <= before) {
        return Err(odd());
    }
    Ok(Some((from, to)))
}

/// More than Facebook ever asks for in one go.
const MOST_AT_ONCE: u64 = 256 << 20;

/// Bytes sent, of how many.
type Told<'a> = &'a (dyn Fn(u64, u64) + Send + Sync);

/// Send the file in the pieces Facebook asks for. Nothing is posted by this:
/// that takes the "finish" that follows.
async fn send_file(address: &str, token: &str, video: &Path, told: Told<'_>) -> Result<Begun, String> {
    use tokio::io::{AsyncReadExt, AsyncSeekExt};
    let read = |err: std::io::Error| format!("Could not read the video: {err}");
    let mut file = tokio::fs::File::open(video).await.map_err(read)?;
    let total = file.metadata().await.map_err(read)?.len();
    if total == 0 {
        return Err("That video file is empty.".into());
    }
    let sender = patient()?;
    let size = total.to_string();
    let begun: Begun =
        ask(sender.post(address).bearer_auth(token).form(&[("upload_phase", "start"), ("file_size", &size)])).await?;
    let mut wants = Wants { start_offset: begun.start_offset.clone(), end_offset: begun.end_offset.clone() };
    let mut at = None;
    told(0, total);
    while let Some((from, to)) = next(&wants, at, total)? {
        let mut bytes = vec![0u8; (to - from) as usize];
        file.seek(std::io::SeekFrom::Start(from)).await.map_err(read)?;
        file.read_exact(&mut bytes).await.map_err(read)?;
        let border = oauth::random_urlsafe(24);
        let body = piece(&border, &begun.upload_session_id, from, &bytes);
        let send = |body: Vec<u8>| {
            ask::<Wants>(
                sender
                    .post(address)
                    .bearer_auth(token)
                    .header(reqwest::header::CONTENT_TYPE, format!("multipart/form-data; boundary={border}"))
                    .body(body),
            )
        };
        wants = match send(body.clone()).await {
            Ok(wants) => wants,
            // A line that dropped for a moment should not cost the whole film.
            Err(_) => {
                tokio::time::sleep(Duration::from_secs(3)).await;
                send(body).await?
            }
        };
        at = Some(from);
        told(to, total);
    }
    Ok(begun)
}

/// Watch a new video until it is ready or `tries` run out.
async fn settle(id: String, token: &str, tries: u32) -> Result<Posted, String> {
    let mut url = None;
    for _ in 0..tries {
        tokio::time::sleep(Duration::from_secs(4)).await;
        // It is posted by now. Not being told how it is doing is no failure.
        let Ok(now) = ask::<VideoState>(
            http().get(graph(&id)).query(&[("fields", "status,permalink_url")]).bearer_auth(token),
        )
        .await
        else {
            continue;
        };
        url = now.permalink_url.as_deref().map(whole).or(url);
        match now.status.and_then(|one| one.video_status).as_deref() {
            Some("ready") => return Ok(Posted { id, url, state: "done", why: None }),
            Some("error" | "upload_failed" | "expired") => {
                return Err("Facebook took the video but could not process it.".into());
            }
            _ => {}
        }
    }
    Ok(Posted { id, url, state: "processing", why: None })
}

/* ── signing in ──────────────────────────────────────────────────────────── */

/// The port and path the answer arrives at on this machine.
fn arrives(redirect: &str) -> (u16, String) {
    match Url::parse(redirect) {
        Ok(url) if matches!(url.host_str(), Some("localhost" | "127.0.0.1")) => {
            (url.port_or_known_default().unwrap_or(80), url.path().to_string())
        }
        _ => (RELAY_PORT, "/callback".into()),
    }
}

fn sign_in_url(id: &str, redirect: &str, state: &str) -> Result<Url, String> {
    let mut url = Url::parse(&format!("https://www.facebook.com/{VERSION}/dialog/oauth"))
        .map_err(|_| "Bad sign-in address.".to_string())?;
    url.query_pairs_mut()
        .append_pair("client_id", id)
        .append_pair("redirect_uri", redirect)
        .append_pair("response_type", "code")
        .append_pair("scope", &SCOPES.join(","))
        .append_pair("state", state);
    Ok(url)
}

fn configured() -> Option<(Client, String, String)> {
    let client = keys::client("facebook")?;
    let secret = client.secret.clone()?;
    let redirect = client.redirect.clone()?;
    Some((client, secret, redirect))
}

async fn connect(app: &AppHandle) -> Result<Account, String> {
    let (client, secret, redirect) = configured().ok_or_else(|| {
        "Save the Facebook client ID, secret and redirect address first, under Publishing keys.".to_string()
    })?;
    let (port, path) = arrives(&redirect);
    let listener = TcpListener::bind(("127.0.0.1", port)).await.map_err(|_| {
        format!("Port {port} is in use, so the sign-in could not come back. Close the other app that is signing in to Facebook, then try again.")
    })?;
    let state = oauth::random_urlsafe(32);
    let url = sign_in_url(&client.id, &redirect, &state)?;
    tauri_plugin_opener::OpenerExt::opener(app)
        .open_url(url.as_str(), None::<&str>)
        .map_err(|_| "Could not open the browser to sign in to Facebook.".to_string())?;

    let back = oauth::wait_for_callback(listener, &state, &path, "Facebook").await?;
    if let Some(error) = back.error.as_deref() {
        return Err(if error == "access_denied" {
            "Sign-in was cancelled, so nothing was connected.".into()
        } else {
            format!("Facebook refused the sign-in ({}).", oauth::tidy(error))
        });
    }
    let code = back.code.ok_or_else(|| "Facebook did not finish the sign-in.".to_string())?;

    // As a form, so that neither the code nor the secret is in an address.
    let form = |more: &[(&str, &str)]| {
        let mut all = vec![("client_id", client.id.as_str()), ("client_secret", secret.as_str())];
        all.extend_from_slice(more);
        http().post(graph("oauth/access_token")).form(&all)
    };
    let short: Token = ask(form(&[("code", &code), ("redirect_uri", &redirect)])).await?;
    // The first one lasts an hour or two; this one about sixty days.
    let long: Token = ask(form(&[
        ("grant_type", "fb_exchange_token"),
        ("fb_exchange_token", &short.access_token),
    ]))
    .await?;

    let me: Me = ask(
        http()
            .get(graph("me"))
            .query(&[("fields", "id,name,picture.width(96).height(96){url}")])
            .bearer_auth(&long.access_token),
    )
    .await?;
    Ok(Account {
        pages: pages_of(&long.access_token).await?,
        id: me.id,
        name: me.name.unwrap_or_else(|| "Facebook account".into()),
        picture: me.picture.and_then(|one| one.data.url),
        added: now_unix(),
        token: long.access_token,
    })
}

/* ── commands ────────────────────────────────────────────────────────────── */

fn flow() -> &'static Mutex<()> {
    static FLOW: OnceLock<Mutex<()>> = OnceLock::new();
    FLOW.get_or_init(|| Mutex::new(()))
}

fn stop() -> &'static Notify {
    static STOP: OnceLock<Notify> = OnceLock::new();
    STOP.get_or_init(Notify::new)
}

/// Who is connected, with the Pages as last seen. Asks Facebook nothing.
#[tauri::command]
pub async fn facebook_desk(app: AppHandle) -> Result<Desk, String> {
    Ok(Desk {
        drafts: true,
        configured: configured().is_some(),
        accounts: list(&data_dir(&app)?).into_iter().map(AccountView::from).collect(),
    })
}

/// Sign in to an account, or to one already here again.
#[tauri::command]
pub async fn facebook_connect(app: AppHandle) -> Result<AccountView, String> {
    let Ok(_busy) = flow().try_lock() else {
        return Err("A sign-in is already open. Finish or cancel that one first.".into());
    };
    let data = data_dir(&app)?;
    // Facebook shows some mistakes on its own page and never comes back, so
    // waiting can be ended from here.
    let mut account = tokio::select! {
        got = connect(&app) => got?,
        _ = stop().notified() => return Err("Cancelled.".into()),
    };
    if let Ok(was) = load(&data, &account.id) {
        account.added = was.added;
    }
    save(&data, &account)?;
    Ok(account.into())
}

#[tauri::command]
pub fn facebook_cancel() {
    // Only wakes somebody who is waiting: none is kept for the next sign-in.
    stop().notify_waiters();
}

/// The Pages of one account, asked for again.
#[tauri::command]
pub async fn facebook_pages(app: AppHandle, account_id: String) -> Result<AccountView, String> {
    let data = data_dir(&app)?;
    let token = load(&data, &account_id)?.token;
    let pages = tokio::time::timeout(Duration::from_secs(90), pages_of(&token))
        .await
        .map_err(|_| "Facebook took too long to answer. Try again.".to_string())??;
    // Read again: it may have been removed or connected again meanwhile.
    let mut account = load(&data, &account_id)?;
    account.pages = pages;
    save(&data, &account)?;
    Ok(account.into())
}

/// How far an upload has got.
#[derive(Serialize, Clone)]
struct Sent<'a> {
    page: &'a str,
    sent: u64,
    total: u64,
}

/// Put one video on one Page, now or at a moment in epoch milliseconds, or as
/// a draft that only those who run the Page can see.
#[tauri::command]
pub async fn facebook_publish(
    app: AppHandle,
    page_id: String,
    file_path: String,
    title: String,
    caption: String,
    publish_at: Option<f64>,
    draft: bool,
) -> Result<Posted, String> {
    let told = |sent, total| {
        let _ = app.emit("facebook://progress", Sent { page: &page_id, sent, total });
    };
    publish(&data_dir(&app)?, &page_id, &file_path, &title, &caption, publish_at, draft, &told).await
}

async fn publish(
    data: &Path,
    page_id: &str,
    file_path: &str,
    title: &str,
    caption: &str,
    publish_at: Option<f64>,
    draft: bool,
    told: Told<'_>,
) -> Result<Posted, String> {
    if draft && publish_at.is_some() {
        return Err("A private video has no time to go public at. Choose one or the other.".into());
    }
    let video = checked_video(file_path)?;
    let at = goes_at(publish_at, now_unix())?;
    // By the Pages on the list, so that nothing else can be named here.
    let account = list(data)
        .into_iter()
        .find(|one| one.pages.iter().any(|page| page.id == page_id && page.can_post))
        .ok_or_else(|| "That Page is not connected any more. Look in Settings, under Facebook Pages.".to_string())?;
    let page: Token = ask(
        http().get(graph(page_id)).query(&[("fields", "access_token")]).bearer_auth(&account.token),
    )
    .await?;
    let address = format!("https://graph-video.facebook.com/{VERSION}/{page_id}/videos");
    let begun = send_file(&address, &page.access_token, &video, told).await?;
    // The upload may have taken a while.
    goes_at(publish_at, now_unix())?;

    let unsure = |why: &str| Posted { id: String::new(), url: None, state: "unsure", why: Some(why.into()) };
    let sent = patient()?
        .post(&address)
        .bearer_auth(&page.access_token)
        .form(&details(&begun.upload_session_id, title, caption, at, draft))
        .send()
        .await;
    // From here on a lost answer is not a "no": sending it again could post it twice.
    let lost = "The connection was lost at the last moment. Look on the Page before you post it again.";
    let Ok(response) = sent else { return Ok(unsure(lost)) };
    let status = response.status();
    let Ok(body) = response.text().await else { return Ok(unsure(lost)) };
    if status.is_client_error() {
        return Err(problem(status.as_u16(), &body));
    }
    if !serde_json::from_str::<Finished>(&body).is_ok_and(|one| one.success) {
        return Ok(unsure("Facebook did not say whether it took the video. Look on the Page before you post it again."));
    }
    // A scheduled one has only to be taken in; nobody can see it yet.
    settle(begun.video_id, &page.access_token, if at.is_some() { 5 } else { 45 }).await
}

/// Forget an account on this machine only. Asking Facebook to drop the app
/// would also sign out any other program that uses the same Facebook app.
#[tauri::command]
pub async fn facebook_forget(app: AppHandle, account_id: String) -> Result<(), String> {
    match std::fs::remove_file(file(&data_dir(&app)?, &account_id)?) {
        Err(err) if err.kind() != std::io::ErrorKind::NotFound => Err(format!("Could not remove the account: {err}")),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_answer_arrives_where_the_page_sends_it() {
        assert_eq!(arrives("https://a.example/facebook-redirect.html"), (8721, "/callback".into()));
        assert_eq!(arrives("http://localhost:3000/fb/back"), (3000, "/fb/back".into()));
    }

    #[test]
    fn the_sign_in_address_carries_what_facebook_needs_and_no_secret() {
        let url = sign_in_url("123", "https://a.example/x.html", "st").unwrap();
        assert_eq!((url.scheme(), url.host_str()), ("https", Some("www.facebook.com")));
        let has = |key: &str, value: &str| url.query_pairs().any(|(k, v)| k == key && v == value);
        assert!(has("client_id", "123") && has("redirect_uri", "https://a.example/x.html") && has("state", "st"));
        assert!(!url.as_str().contains("secret"));
    }

    #[test]
    fn a_page_is_read_and_so_is_whether_there_are_more() {
        let got: PageList = serde_json::from_str(
            r#"{"data":[{"id":"1","name":"ហាង","category":"Shop","tasks":["CREATE_CONTENT"],"picture":{"data":{"url":"https://x/y"}}},
                {"id":"2","name":"B","tasks":["ANALYZE"]}],
                "paging":{"cursors":{"before":"a","after":"b"},"next":"https://more"}}"#,
        )
        .unwrap();
        assert_eq!(got.more().as_deref(), Some("b"));
        let pages: Vec<Page> = got.data.into_iter().map(|one| one.page(true)).collect();
        assert_eq!((pages[0].name.as_str(), pages[0].can_post, pages[1].can_post), ("ហាង", true, false));
        // The last lot has cursors too, but no `next`.
        let last: PageList = serde_json::from_str(r#"{"data":[],"paging":{"cursors":{"before":"a","after":"b"}}}"#).unwrap();
        assert_eq!(last.more(), None);
        let none: PageList = serde_json::from_str(r#"{"data":[]}"#).unwrap();
        assert_eq!(none.more(), None);
    }

    #[test]
    fn a_permission_turned_down_is_not_a_permission() {
        let got: Permissions = serde_json::from_str(
            r#"{"data":[{"permission":"pages_show_list","status":"granted"},{"permission":"pages_manage_posts","status":"declined"}]}"#,
        )
        .unwrap();
        assert!(got.has("pages_show_list") && !got.has("pages_manage_posts") && !got.has("other"));
    }

    #[test]
    fn a_time_is_sent_only_when_there_is_one() {
        let has = |all: &[(&str, String)], key: &str| all.iter().find(|(k, _)| *k == key).map(|(_, v)| v.clone());
        let now = details("s", " ចំណងជើង ", " hello ", None, false);
        assert_eq!(has(&now, "published").as_deref(), Some("true"));
        assert_eq!(has(&now, "scheduled_publish_time"), None);
        assert_eq!(has(&now, "description").as_deref(), Some("hello"));
        // Without `published=false` Facebook would show it at once.
        let later = details("s", "t", "", Some(5000), false);
        assert_eq!(has(&later, "published").as_deref(), Some("false"));
        assert_eq!(has(&later, "scheduled_publish_time").as_deref(), Some("5000"));
        assert_eq!(has(&later, "unpublished_content_type"), None);
    }

    #[test]
    fn a_private_one_is_never_sent_as_published() {
        let has = |all: &[(&str, String)], key: &str| all.iter().find(|(k, _)| *k == key).map(|(_, v)| v.clone());
        let hidden = details("s", "t", "", None, true);
        assert_eq!(has(&hidden, "published").as_deref(), Some("false"));
        assert_eq!(has(&hidden, "unpublished_content_type").as_deref(), Some("DRAFT"));
        assert_eq!(has(&hidden, "scheduled_publish_time"), None);
    }

    #[test]
    fn the_pieces_follow_what_facebook_asks_for_and_end() {
        let wants = |a: &str, b: &str| Wants { start_offset: a.into(), end_offset: b.into() };
        assert_eq!(next(&wants("0", "10"), None, 25), Ok(Some((0, 10))));
        assert_eq!(next(&wants("10", "25"), Some(0), 25), Ok(Some((10, 25))));
        assert_eq!(next(&wants("25", "25"), Some(10), 25), Ok(None));
        // The same piece again, past the end, ended early, or nonsense.
        for (a, b) in [("10", "20"), ("20", "30"), ("20", "20"), ("20", "15"), ("x", "20")] {
            assert!(next(&wants(a, b), Some(10), 25).is_err(), "{a} {b}");
        }
        let body = String::from_utf8(piece("BB", "s1", 7, b"bytes")).unwrap();
        assert!(body.contains("name=\"start_offset\"\r\n\r\n7\r\n") && body.contains("\r\n\r\nbytes\r\n--BB--\r\n"), "{body}");
    }

    #[test]
    fn a_time_too_close_is_refused() {
        assert_eq!(goes_at(None, 1000), Ok(None));
        assert!(goes_at(Some(1_000_000.0), 1000).is_err());
        assert!(goes_at(Some(1_300_000.0), 1000).is_err());
        assert_eq!(goes_at(Some(9_000_000.0), 1000), Ok(Some(9000)));
    }

    #[test]
    fn the_state_and_address_of_a_video_are_read() {
        let got: VideoState = serde_json::from_str(
            r#"{"status":{"video_status":"ready","publishing_phase":{"status":"complete"}},"permalink_url":"/reel/12/","id":"12"}"#,
        )
        .unwrap();
        assert_eq!(got.status.unwrap().video_status.as_deref(), Some("ready"));
        assert_eq!(whole(&got.permalink_url.unwrap()), "https://www.facebook.com/reel/12/");
        assert_eq!(whole("https://x/y"), "https://x/y");
    }

    #[test]
    fn a_problem_is_said_in_words() {
        assert!(problem(400, r#"{"error":{"message":"x","code":190}}"#).contains("Connect this account again"));
        assert!(problem(400, r#"{"error":{"message":"Bad thing","code":1}}"#).contains("Bad thing"));
        assert!(problem(502, "<html>").contains("502"));
    }

    #[test]
    fn accounts_are_kept_apart_and_shown_without_their_token() {
        let data = std::env::temp_dir().join(format!("throughline-fb-{}", std::process::id()));
        let one = |id: &str, added| Account {
            id: id.into(), name: "N".into(), picture: None, added, token: "tok-1".into(), pages: vec![],
        };
        save(&data, &one("22", 2)).unwrap();
        save(&data, &one("11", 1)).unwrap();
        assert_eq!(list(&data).iter().map(|a| a.id.as_str()).collect::<Vec<_>>(), ["11", "22"]);
        let shown = serde_json::to_string(&AccountView::from(load(&data, "11").unwrap())).unwrap();
        assert!(!shown.contains("tok-1"), "{shown}");
        assert!(file(&data, "../app-keys").is_err() && file(&data, "").is_err());
    }

    #[tokio::test]
    async fn only_the_answer_to_this_sign_in_is_taken() {
        use tokio::io::{AsyncReadExt, AsyncWriteExt};
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let at = listener.local_addr().unwrap();
        let visit = |target: &'static str| async move {
            let mut s = tokio::net::TcpStream::connect(at).await.unwrap();
            s.write_all(format!("GET {target} HTTP/1.1\r\n\r\n").as_bytes()).await.unwrap();
            let mut said = String::new();
            let _ = s.read_to_string(&mut said).await;
            said
        };
        let waiting = tokio::spawn(oauth::wait_for_callback(listener, "right", "/callback", "Facebook"));
        assert!(visit("/favicon.ico").await.starts_with("HTTP/1.1 404"));
        assert!(visit("/callback?code=bad&state=wrong").await.starts_with("HTTP/1.1 400"));
        let page = visit("/callback?code=good&state=right").await;
        assert!(page.contains("Go back to Throughline"), "{page}");
        assert_eq!(waiting.await.unwrap().unwrap().code.as_deref(), Some("good"));
    }
}
