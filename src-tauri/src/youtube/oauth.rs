//! Signing in to Google, the way an installed app is meant to.
//!
//! Authorization code + PKCE (RFC 7636) + a loopback redirect (RFC 8252 §7.3),
//! which is exactly the flow Google documents for its "Desktop app" client
//! type. The person authenticates in their own browser, on Google's own page;
//! this app never draws a login form and never sees a password.
//!
//! Loopback rather than a custom URL scheme: `http://127.0.0.1:{port}` needs
//! no registration with the OS, and no other app on the machine can claim it
//! the way it could claim `voicestudio://`. The listener binds an ephemeral
//! port, answers one request, and shuts down.
//!
//! Endpoints are pinned here rather than discovered, so nothing at DNS level
//! can redirect the flow.

use std::time::{Duration, SystemTime, UNIX_EPOCH};

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine as _;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::AppHandle;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use url::Url;

const AUTH_ENDPOINT: &str = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_ENDPOINT: &str = "https://oauth2.googleapis.com/token";
const USERINFO_ENDPOINT: &str = "https://openidconnect.googleapis.com/v1/userinfo";
const REVOKE_ENDPOINT: &str = "https://oauth2.googleapis.com/revoke";

/// The least this feature can work with.
///
/// `youtube.upload` is what lets a person put a video on their own channel; it
/// needs no Google app review for that case. `youtube.readonly` is only so the
/// app can *show* which channel an upload will land on — `youtube.upload`
/// alone cannot read `channels.list?mine=true`. Nothing broader is asked for:
/// no Drive, no Gmail, no `youtube.force-ssl` (which would allow deleting).
pub const SCOPES: &[&str] = &[
    "openid",
    "https://www.googleapis.com/auth/userinfo.profile",
    "https://www.googleapis.com/auth/youtube.upload",
    "https://www.googleapis.com/auth/youtube.readonly",
];

/// How long the person has to finish signing in before the listener gives up.
const FLOW_TIMEOUT: Duration = Duration::from_secs(300);

/// Treat a token as expired this long before it really is, so a request never
/// goes out with one that dies in flight.
const EXPIRY_SKEW: i64 = 60;

pub fn now_unix() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

/// A bearer credential for one Google account.
///
/// `Serialize`/`Deserialize` exist for exactly one reason: so the store can
/// write it to disk. No `#[tauri::command]` returns this type, so it never
/// crosses into JavaScript. `Debug` is written by hand so that a stray `{:?}`
/// in a log line prints markers instead of the token.
#[derive(Clone, Serialize, Deserialize)]
pub struct Credential {
    pub access_token: String,
    pub refresh_token: Option<String>,
    /// Unix seconds at which `access_token` stops working, when Google said.
    pub expires_at: Option<i64>,
    pub scopes: Vec<String>,
}

impl Credential {
    pub fn is_expired(&self) -> bool {
        match self.expires_at {
            Some(at) => now_unix() + EXPIRY_SKEW >= at,
            // No stated expiry: the API call itself is the authority.
            None => false,
        }
    }

    pub fn can_upload(&self) -> bool {
        self.scopes
            .iter()
            .any(|s| s.ends_with("/auth/youtube.upload"))
    }
}

impl std::fmt::Debug for Credential {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("Credential")
            .field("access_token", &"<redacted>")
            .field("refresh_token", &self.refresh_token.as_ref().map(|_| "<redacted>"))
            .field("expires_at", &self.expires_at)
            .field("scopes", &self.scopes)
            .finish()
    }
}

/// Who signed in. All of this comes back from Google about the person's own
/// account, and none of it is sent anywhere else.
pub struct Profile {
    pub id: String,
    pub name: String,
    pub email: Option<String>,
    pub avatar: Option<String>,
}

/* ── the OAuth client this app is registered as ──────────────────────────── */

/// The client id and secret issued to this app by Google.
///
/// These are *application* configuration, not anyone's credential. They are
/// read from a real environment variable first, then from whatever `build.rs`
/// baked in from `.env` at compile time — a packaged app has no `.env` beside
/// it to read, so the baked-in value is what makes it work after shipping.
///
/// Google issues a "client secret" even for a Desktop client, and RFC 8252
/// §8.5 along with Google's own documentation acknowledge that it is **not**
/// confidential in an installed app. PKCE is what actually secures this flow;
/// the secret is sent only because Google's token endpoint still expects it.
fn setting(key: &str) -> Option<String> {
    if let Ok(value) = std::env::var(key) {
        let value = value.trim().to_string();
        if !value.is_empty() {
            return Some(value);
        }
    }
    // `option_env!` needs a literal, so the keys are spelled out.
    match key {
        "GOOGLE_CLIENT_ID" => option_env!("GOOGLE_CLIENT_ID"),
        "GOOGLE_CLIENT_SECRET" => option_env!("GOOGLE_CLIENT_SECRET"),
        _ => None,
    }
    .map(str::trim)
    .filter(|value| !value.is_empty())
    .map(str::to_string)
}

pub fn client_id() -> Option<String> {
    setting("GOOGLE_CLIENT_ID")
}

fn client_secret() -> Option<String> {
    setting("GOOGLE_CLIENT_SECRET")
}

/// True when this build knows which Google app it is. False means the feature
/// cannot be used at all, and the interface says so rather than offering a
/// button that fails.
pub fn configured() -> bool {
    client_id().is_some()
}

/* ── PKCE and state ──────────────────────────────────────────────────────── */

fn random_urlsafe(bytes: usize) -> String {
    let mut buf = vec![0u8; bytes];
    rand::thread_rng().fill_bytes(&mut buf);
    URL_SAFE_NO_PAD.encode(buf)
}

struct Pkce {
    verifier: String,
    challenge: String,
}

impl Pkce {
    fn generate() -> Self {
        // RFC 7636 allows 43–128 characters; 32 random bytes gives 43.
        let verifier = random_urlsafe(32);
        let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
        Self { verifier, challenge }
    }
}

/// Compare the returned `state` against the expected one without letting an
/// early mismatch shorten the loop.
fn state_matches(expected: &str, returned: Option<&str>) -> bool {
    let Some(returned) = returned else { return false };
    let (a, b) = (expected.as_bytes(), returned.as_bytes());
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (x, y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

/* ── the redirect the browser comes back to ──────────────────────────────── */

/// What Google put on the end of the redirect.
#[derive(Default)]
struct Callback {
    code: Option<String>,
    state: Option<String>,
    error: Option<String>,
}

impl Callback {
    fn from_query(query: &str) -> Self {
        let mut out = Callback::default();
        for (key, value) in url::form_urlencoded::parse(query.as_bytes()) {
            match key.as_ref() {
                "code" => out.code = Some(value.into_owned()),
                "state" => out.state = Some(value.into_owned()),
                "error" => out.error = Some(value.into_owned()),
                _ => {}
            }
        }
        out
    }
}

/// A browser GET of our redirect is well under 8 KiB. Anything bigger is not
/// the request we are waiting for.
const MAX_REQUEST_BYTES: usize = 8 * 1024;

/// Read the request line and return its target (`/callback?code=…`).
///
/// The target carries the authorization code. It is parsed here and never
/// logged, printed or written anywhere.
async fn request_target(stream: &mut tokio::net::TcpStream) -> Option<String> {
    let mut buf = Vec::with_capacity(1024);
    let mut chunk = [0u8; 1024];
    loop {
        let read = stream.read(&mut chunk).await.ok()?;
        if read == 0 {
            return None;
        }
        buf.extend_from_slice(&chunk[..read]);
        if buf.len() > MAX_REQUEST_BYTES {
            return None;
        }
        // The request line ends at the first CRLF; a GET has no body worth
        // reading, so the headers can be left on the socket.
        if let Some(at) = buf.windows(2).position(|w| w == b"\r\n") {
            let line = std::str::from_utf8(&buf[..at]).ok()?;
            let mut parts = line.split(' ');
            let method = parts.next()?;
            let target = parts.next()?;
            if method != "GET" {
                return None;
            }
            return Some(target.to_string());
        }
    }
}

async fn respond(stream: &mut tokio::net::TcpStream, status: u16, body: &str) {
    let reason = match status {
        200 => "OK",
        400 => "Bad Request",
        _ => "Not Found",
    };
    let head = format!(
        "HTTP/1.1 {status} {reason}\r\n\
         Content-Type: text/html; charset=utf-8\r\n\
         Content-Length: {len}\r\n\
         Cache-Control: no-store\r\n\
         Connection: close\r\n\r\n",
        len = body.len()
    );
    let _ = stream.write_all(head.as_bytes()).await;
    let _ = stream.write_all(body.as_bytes()).await;
    let _ = stream.flush().await;
}

/// The tab the person is left looking at. Entirely self-contained: no external
/// request, so it renders the same offline and leaks no referrer. It never
/// echoes a parameter back, because `error_description` is text Google
/// controls.
fn page(ok: bool, title: &str, line: &str) -> String {
    let accent = if ok { "#34d399" } else { "#f87171" };
    let glyph = if ok { "&#10003;" } else { "&#10005;" };
    format!(
        r#"<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>{title}</title>
<style>
*{{box-sizing:border-box}}
body{{margin:0;min-height:100vh;display:grid;place-items:center;
background:#0b0d12;color:#e8eaf0;
font:16px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif}}
.card{{max-width:26rem;padding:3rem 2.5rem;text-align:center;
background:#12151d;border:1px solid #232838;border-radius:20px;
box-shadow:0 24px 60px rgba(0,0,0,.45)}}
.mark{{width:56px;height:56px;margin:0 auto 1.5rem;display:grid;place-items:center;
border-radius:50%;font-size:26px;color:{accent};
background:color-mix(in srgb,{accent} 14%,transparent);
border:1px solid color-mix(in srgb,{accent} 35%,transparent)}}
h1{{margin:0 0 .5rem;font-size:1.375rem;letter-spacing:-.02em}}
p{{margin:0;color:#8f97ab;font-size:.9375rem}}
</style></head><body>
<div class="card"><div class="mark">{glyph}</div><h1>{title}</h1><p>{line}</p></div>
</body></html>"#
    )
}

/// Bind loopback, open Google's consent page, and wait for the redirect.
async fn wait_for_callback(listener: TcpListener, expected_state: &str) -> Result<Callback, String> {
    let deadline = tokio::time::Instant::now() + FLOW_TIMEOUT;
    loop {
        let accepted = tokio::time::timeout_at(deadline, listener.accept()).await;
        let mut stream = match accepted {
            Err(_) => {
                return Err(
                    "The sign-in took too long. Click Connect again when the browser is ready."
                        .into(),
                )
            }
            Ok(Err(_)) => continue,
            Ok(Ok((stream, _peer))) => stream,
        };

        let Some(target) = request_target(&mut stream).await else {
            respond(&mut stream, 400, &page(false, "Not part of signing in", "You can close this tab.")).await;
            continue;
        };
        let (path, query) = target.split_once('?').unwrap_or((target.as_str(), ""));

        // A favicon probe or a port scan must not cancel a sign-in that is
        // still going on in the browser.
        if path != "/callback" {
            respond(&mut stream, 404, &page(false, "Not found", "You can close this tab.")).await;
            continue;
        }

        let data = Callback::from_query(query);
        let body = if data.error.as_deref() == Some("access_denied") {
            page(
                false,
                "Sign-in cancelled",
                "Nothing was connected. Close this tab and try again from Voice Studio.",
            )
        } else if data.error.is_some() {
            page(
                false,
                "Google refused the request",
                "Close this tab — Voice Studio will say what happened.",
            )
        } else if data.code.is_some() && state_matches(expected_state, data.state.as_deref()) {
            page(
                true,
                "Connected",
                "Your YouTube account is connected. You can close this tab and go back to Voice Studio.",
            )
        } else {
            respond(&mut stream, 400, &page(false, "Missing parameters", "You can close this tab.")).await;
            continue;
        };

        respond(&mut stream, 200, &body).await;
        let _ = stream.shutdown().await;
        return Ok(data);
    }
}

/* ── talking to Google ───────────────────────────────────────────────────── */

pub fn http() -> reqwest::Client {
    reqwest::Client::builder()
        .https_only(true)
        .timeout(Duration::from_secs(30))
        // Deliberately a product name and nothing else: no machine name, no
        // account, nothing about who is using it.
        .user_agent(concat!("VoiceStudio/", env!("CARGO_PKG_VERSION")))
        .build()
        .unwrap_or_default()
}

#[derive(Deserialize)]
struct TokenResponse {
    access_token: String,
    #[serde(default)]
    refresh_token: Option<String>,
    #[serde(default)]
    expires_in: Option<i64>,
    #[serde(default)]
    scope: Option<String>,
}

impl TokenResponse {
    fn into_credential(self) -> Credential {
        let scopes = self
            .scope
            .as_deref()
            .map(|s| s.split_whitespace().map(str::to_string).collect::<Vec<_>>())
            .filter(|list| !list.is_empty())
            .unwrap_or_else(|| SCOPES.iter().map(|s| s.to_string()).collect());
        Credential {
            expires_at: self.expires_in.map(|secs| now_unix() + secs),
            access_token: self.access_token,
            refresh_token: self.refresh_token,
            scopes,
        }
    }
}

/// POST the token endpoint.
///
/// The error body of a token endpoint can echo the submitted code back, so
/// only the status class is ever surfaced.
async fn post_token(form: &[(&str, &str)]) -> Result<TokenResponse, String> {
    let response = http()
        .post(TOKEN_ENDPOINT)
        .form(form)
        .send()
        .await
        .map_err(|_| "Could not reach Google. Check the internet connection.".to_string())?;

    let status = response.status();
    if !status.is_success() {
        return Err(format!(
            "Google turned down the sign-in (HTTP {}). If this keeps happening the app's Google \
             client id or secret is wrong.",
            status.as_u16()
        ));
    }
    response
        .json::<TokenResponse>()
        .await
        .map_err(|_| "Google answered with something this app could not read.".to_string())
}

async fn profile_for(credential: &Credential) -> Result<Profile, String> {
    #[derive(Deserialize)]
    struct UserInfo {
        sub: String,
        #[serde(default)]
        name: Option<String>,
        #[serde(default)]
        given_name: Option<String>,
        #[serde(default)]
        picture: Option<String>,
        #[serde(default)]
        email: Option<String>,
    }

    let response = http()
        .get(USERINFO_ENDPOINT)
        .bearer_auth(&credential.access_token)
        .send()
        .await
        .map_err(|_| "Could not reach Google. Check the internet connection.".to_string())?;

    if !response.status().is_success() {
        return Err(format!(
            "Google would not say who signed in (HTTP {}).",
            response.status().as_u16()
        ));
    }
    let info: UserInfo = response
        .json()
        .await
        .map_err(|_| "Google answered with something this app could not read.".to_string())?;

    Ok(Profile {
        name: info
            .name
            .or(info.given_name)
            .or_else(|| info.email.clone())
            .unwrap_or_else(|| "Google account".into()),
        id: info.sub,
        email: info.email,
        avatar: info.picture,
    })
}

/// Check there is a network before sending anyone to their browser.
///
/// Opening a browser always "succeeds" — the opener launches the application
/// and cannot know the page will not load. Without this, someone offline
/// watches "Waiting for Google" for the full five minutes and is then told the
/// sign-in timed out, which points at the wrong problem.
async fn reachable() -> Result<(), String> {
    let probe = tokio::time::timeout(
        Duration::from_secs(5),
        tokio::net::TcpStream::connect(("accounts.google.com", 443)),
    )
    .await;
    match probe {
        Ok(Ok(_)) => Ok(()),
        _ => Err("Could not reach Google. Check the internet connection.".into()),
    }
}

/// Run one whole sign-in: browser, consent, redirect, token exchange.
///
/// Returns a fresh credential and who it belongs to, and persists nothing —
/// the caller decides where it goes.
pub async fn connect(app: &AppHandle) -> Result<(Credential, Profile), String> {
    let client_id = client_id().ok_or_else(|| {
        "This build has no Google client id, so it cannot sign in to YouTube. See \
         .env.example in the project for how to set one."
            .to_string()
    })?;

    // Bind before building the URL: the redirect has to carry the port. Port 0
    // means the OS picks, so two sign-ins can never collide.
    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|_| "Could not open a local port to finish the sign-in.".to_string())?;
    let port = listener
        .local_addr()
        .map_err(|_| "Could not open a local port to finish the sign-in.".to_string())?
        .port();
    let redirect_uri = format!("http://127.0.0.1:{port}/callback");

    let state = random_urlsafe(32);
    let pkce = Pkce::generate();

    let mut url = Url::parse(AUTH_ENDPOINT).map_err(|_| "Bad sign-in address.".to_string())?;
    url.query_pairs_mut()
        .append_pair("client_id", &client_id)
        .append_pair("redirect_uri", &redirect_uri)
        .append_pair("response_type", "code")
        .append_pair("scope", &SCOPES.join(" "))
        .append_pair("state", &state)
        .append_pair("code_challenge", &pkce.challenge)
        .append_pair("code_challenge_method", "S256")
        // Both are needed to get a refresh token for an installed app, and
        // `select_account` is what lets a second channel be added without
        // signing the first one out.
        .append_pair("access_type", "offline")
        .append_pair("prompt", "select_account consent");

    reachable().await?;

    tauri_plugin_opener::OpenerExt::opener(app)
        .open_url(url.as_str(), None::<&str>)
        .map_err(|_| "Could not open the browser to sign in to Google.".to_string())?;

    let callback = wait_for_callback(listener, &state).await?;

    if callback.error.as_deref() == Some("access_denied") {
        return Err("Sign-in was cancelled, so nothing was connected.".into());
    }
    if let Some(error) = callback.error.as_deref() {
        return Err(format!("Google refused the sign-in ({}).", tidy(error)));
    }
    // Checked here rather than inside the listener loop too, so the exchange
    // can never run on a callback that did not match.
    if !state_matches(&state, callback.state.as_deref()) {
        return Err("That sign-in did not come back from the page this app opened.".into());
    }
    let code = callback
        .code
        .ok_or_else(|| "Google did not send an authorization code.".to_string())?;

    let secret = client_secret();
    let mut form: Vec<(&str, &str)> = vec![
        ("client_id", &client_id),
        ("code", &code),
        ("code_verifier", &pkce.verifier),
        ("grant_type", "authorization_code"),
        ("redirect_uri", &redirect_uri),
    ];
    if let Some(secret) = secret.as_deref() {
        form.push(("client_secret", secret));
    }

    let credential = post_token(&form).await?.into_credential();
    if !credential.can_upload() {
        return Err(
            "That sign-in did not grant permission to upload to YouTube. Connect again and leave \
             the YouTube boxes ticked on Google's page."
                .into(),
        );
    }
    let profile = profile_for(&credential).await?;
    Ok((credential, profile))
}

/// Trade the refresh token for a new access token.
pub async fn refresh(credential: &Credential) -> Result<Credential, String> {
    let refresh_token = credential.refresh_token.as_deref().ok_or_else(|| {
        "This account has to be connected again — Google did not leave a way to renew it."
            .to_string()
    })?;
    let client_id = client_id().ok_or_else(|| {
        "This build has no Google client id, so it cannot renew the sign-in.".to_string()
    })?;

    let secret = client_secret();
    let mut form: Vec<(&str, &str)> = vec![
        ("client_id", &client_id),
        ("refresh_token", refresh_token),
        ("grant_type", "refresh_token"),
    ];
    if let Some(secret) = secret.as_deref() {
        form.push(("client_secret", secret));
    }

    let mut fresh = post_token(&form).await?.into_credential();
    // A refresh answer usually leaves the refresh token out. Keeping the old
    // one is what stops the account quietly becoming un-renewable.
    if fresh.refresh_token.is_none() {
        fresh.refresh_token = credential.refresh_token.clone();
    }
    Ok(fresh)
}

/// Tell Google to forget the grant. Best effort: the local account is removed
/// either way, so a network failure can never leave someone unable to
/// disconnect.
pub async fn revoke(credential: &Credential) {
    let token = credential
        .refresh_token
        .as_deref()
        .unwrap_or(&credential.access_token);
    let _ = http()
        .post(REVOKE_ENDPOINT)
        .form(&[("token", token)])
        .send()
        .await;
}

/// An OAuth error code is a short ASCII identifier. Anything else is dropped
/// rather than passed through into a message shown to someone.
fn tidy(raw: &str) -> String {
    let cleaned: String = raw
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
        .take(64)
        .collect();
    if cleaned.is_empty() {
        "unknown_error".into()
    } else {
        cleaned
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_endpoint_is_https() {
        for endpoint in [AUTH_ENDPOINT, TOKEN_ENDPOINT, USERINFO_ENDPOINT, REVOKE_ENDPOINT] {
            assert!(endpoint.starts_with("https://"), "{endpoint} is not HTTPS");
        }
    }

    #[test]
    fn the_scopes_are_the_narrow_ones() {
        let asked = SCOPES.join(" ");
        assert!(asked.contains("youtube.upload"));
        assert!(asked.contains("youtube.readonly"));
        for forbidden in ["drive", "gmail", "photoslibrary", "youtube.force-ssl"] {
            assert!(!asked.contains(forbidden), "over-broad scope asked for: {asked}");
        }
    }

    #[test]
    fn pkce_challenge_is_the_s256_of_the_verifier() {
        let pkce = Pkce::generate();
        assert_eq!(
            pkce.challenge,
            URL_SAFE_NO_PAD.encode(Sha256::digest(pkce.verifier.as_bytes()))
        );
        assert!((43..=128).contains(&pkce.verifier.len()));
        assert_ne!(Pkce::generate().verifier, pkce.verifier);
    }

    #[test]
    fn state_must_match_exactly() {
        assert!(state_matches("abc", Some("abc")));
        assert!(!state_matches("abc", Some("abd")));
        assert!(!state_matches("abc", Some("abcd")));
        assert!(!state_matches("abc", Some("")));
        assert!(!state_matches("abc", None));
    }

    #[test]
    fn the_browser_page_never_echoes_the_code_back() {
        let shown = page(true, "Connected", "You can close this tab.");
        assert!(!shown.contains("code="));
        assert!(!shown.contains("state="));
    }

    #[test]
    fn a_callback_is_parsed_either_way() {
        let good = Callback::from_query("code=abc123&state=xyz&scope=openid+profile");
        assert_eq!(good.code.as_deref(), Some("abc123"));
        assert_eq!(good.state.as_deref(), Some("xyz"));
        assert!(good.error.is_none());

        let refused = Callback::from_query("error=access_denied&state=xyz");
        assert_eq!(refused.error.as_deref(), Some("access_denied"));
        assert!(refused.code.is_none());
    }

    #[test]
    fn an_error_code_cannot_carry_markup_into_the_interface() {
        assert_eq!(tidy("access_denied"), "access_denied");
        assert_eq!(tidy("<script>alert(1)</script>"), "scriptalert1script");
        assert_eq!(tidy("   "), "unknown_error");
    }

    #[test]
    fn expiry_is_judged_with_a_margin() {
        let live = Credential {
            access_token: "a".into(),
            refresh_token: None,
            expires_at: Some(now_unix() + 3600),
            scopes: vec![],
        };
        assert!(!live.is_expired());

        // Inside the skew: still technically valid, treated as gone.
        let dying = Credential { expires_at: Some(now_unix() + 5), ..live.clone() };
        assert!(dying.is_expired());

        // No stated expiry means the API call is the authority.
        let unknown = Credential { expires_at: None, ..live.clone() };
        assert!(!unknown.is_expired());
    }

    #[test]
    fn a_credential_never_prints_its_token() {
        let credential = Credential {
            access_token: "ya29.secret".into(),
            refresh_token: Some("1//secret".into()),
            expires_at: None,
            scopes: vec![],
        };
        let printed = format!("{credential:?}");
        assert!(!printed.contains("ya29.secret"));
        assert!(!printed.contains("1//secret"));
        assert!(printed.contains("redacted"));
    }

    #[test]
    fn upload_permission_is_read_off_the_granted_scopes() {
        let mut credential = Credential {
            access_token: "a".into(),
            refresh_token: None,
            expires_at: None,
            scopes: vec!["https://www.googleapis.com/auth/youtube.upload".into()],
        };
        assert!(credential.can_upload());
        // Signing in for the profile alone must not look like permission to post.
        credential.scopes = vec!["openid".into(), "https://www.googleapis.com/auth/userinfo.profile".into()];
        assert!(!credential.can_upload());
    }
}
