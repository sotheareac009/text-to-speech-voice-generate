//! The two YouTube Data API v3 calls this feature needs: which channel am I,
//! and put this video on it.
//!
//! Uploading uses the **resumable** protocol rather than multipart. Two
//! reasons: `multipart/form-data`, which is what most HTTP clients speak, is
//! not the `multipart/related` YouTube's multipart upload wants — and the
//! resumable path sends the file in chunks, so the interface can show how far
//! along it is and a long upload is not one opaque wait.

use std::path::Path;

use serde::Serialize;
use tokio::io::{AsyncReadExt, AsyncSeekExt};

use super::oauth::http;

const START_URL: &str =
    "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status";

/// How much goes up at a time.
///
/// Google requires every chunk but the last to be a multiple of 256 KiB, and
/// recommends at least 8 MiB for throughput. 8 MiB it is: a typical short is
/// one or two chunks, so progress is reported without making the upload itself
/// slower by chattering.
const CHUNK: u64 = 8 * 1024 * 1024;

/// A channel the signed-in account can upload to.
#[derive(Debug, Clone, Serialize)]
pub struct Channel {
    pub id: String,
    pub title: String,
    pub avatar: Option<String>,
}

/// The channel(s) this login uploads to.
///
/// An ordinary Google account has exactly one and the upload lands there. An
/// account with Brand Accounts has several, and the one picked during sign-in
/// is the one that receives uploads. None at all is worth showing: uploading
/// needs a YouTube channel to exist first.
pub async fn my_channels(access_token: &str) -> Result<Vec<Channel>, String> {
    #[derive(serde::Deserialize)]
    struct Answer {
        #[serde(default)]
        items: Vec<Item>,
    }
    #[derive(serde::Deserialize)]
    struct Item {
        id: String,
        snippet: Snippet,
    }
    #[derive(serde::Deserialize)]
    struct Snippet {
        title: String,
        #[serde(default)]
        thumbnails: Option<Thumbs>,
    }
    #[derive(serde::Deserialize)]
    struct Thumbs {
        #[serde(default)]
        default: Option<Thumb>,
    }
    #[derive(serde::Deserialize)]
    struct Thumb {
        url: String,
    }

    let response = http()
        .get("https://www.googleapis.com/youtube/v3/channels")
        .query(&[("part", "snippet"), ("mine", "true")])
        .bearer_auth(access_token)
        .send()
        .await
        .map_err(|_| "Could not reach YouTube. Check the internet connection.".to_string())?;

    if !response.status().is_success() {
        return Err(complaint(response).await);
    }
    let answer: Answer = response
        .json()
        .await
        .map_err(|_| "YouTube answered with something this app could not read.".to_string())?;

    Ok(answer
        .items
        .into_iter()
        .map(|item| Channel {
            id: item.id,
            title: item.snippet.title,
            avatar: item.snippet.thumbnails.and_then(|t| t.default).map(|t| t.url),
        })
        .collect())
}

/// Who may see the video once it is up.
#[derive(Debug, Clone, Copy)]
pub enum Privacy {
    Public,
    Unlisted,
    Private,
}

impl Privacy {
    fn as_str(self) -> &'static str {
        match self {
            Privacy::Public => "public",
            Privacy::Unlisted => "unlisted",
            Privacy::Private => "private",
        }
    }

    /// Anything unrecognised becomes the cautious answer rather than an error:
    /// a typo must never turn into an accidentally public video.
    pub fn parse(value: &str) -> Privacy {
        match value {
            "public" => Privacy::Public,
            "unlisted" => Privacy::Unlisted,
            _ => Privacy::Private,
        }
    }
}

fn mime_for(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .as_deref()
    {
        Some("mp4") | Some("m4v") => "video/mp4",
        Some("mov") => "video/quicktime",
        Some("webm") => "video/webm",
        Some("mkv") => "video/x-matroska",
        _ => "video/*",
    }
}

/// YouTube refuses a title that is empty, longer than 100 characters, or has
/// `<` or `>` in it. Tidy rather than fail: a video that has already been
/// rendered should not be held hostage by a stray angle bracket.
pub fn tidy_title(title: &str) -> String {
    let cleaned: String = title
        .trim()
        .chars()
        .filter(|c| *c != '<' && *c != '>')
        .take(100)
        .collect();
    let cleaned = cleaned.trim();
    if cleaned.is_empty() {
        "Untitled".to_string()
    } else {
        cleaned.to_string()
    }
}

/// Same rules, 5,000 characters, and an empty one is allowed.
pub fn tidy_description(description: &str) -> String {
    description
        .trim()
        .chars()
        .filter(|c| *c != '<' && *c != '>')
        .take(5000)
        .collect()
}

/// When the video becomes visible.
///
/// Scheduling is not a fourth privacy setting; it is YouTube holding a
/// `private` video and turning it public itself at a stated moment. The two
/// are kept in one type because they are one question — when can people see
/// this — and because keeping them apart invites the mistake of sending a
/// publish time beside `public`, which YouTube ignores.
#[derive(Debug, Clone)]
pub enum Release {
    /// Visible as soon as it is up, to whoever this allows.
    Now(Privacy),
    /// Private until this instant, then public. An ISO 8601 UTC time.
    At(String),
}

/// A moment in the future, written the way YouTube wants it.
///
/// Takes epoch milliseconds rather than a written date, because the page has
/// a clock and a time zone and this does not: parsing "2026-01-02T15:04" here
/// would mean guessing which hour on Earth somebody meant.
///
/// A time in the past is refused rather than sent. YouTube's own rule is that
/// "scheduling a time in the past publishes the video immediately" — so a
/// stale value, or a page left open overnight, would publish something the
/// moment it was uploaded. Refusing is the only safe reading of a time that
/// has already gone.
pub fn release_at(millis: i64, now_millis: i64) -> Result<Release, String> {
    if millis <= now_millis {
        return Err(
            "That publish time has already passed. YouTube would make the video public \
             immediately, so pick a time in the future."
                .into(),
        );
    }
    let when = chrono::DateTime::from_timestamp_millis(millis)
        .ok_or("That publish time is not a real date.")?;
    Ok(Release::At(
        when.to_rfc3339_opts(chrono::SecondsFormat::Secs, true),
    ))
}

/// The clock, as epoch milliseconds. Separate so `release_at` can be tested
/// against a fixed moment instead of whenever the test happens to run.
pub fn now_millis() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|since| since.as_millis() as i64)
        .unwrap_or(0)
}

/// What a video is declared as, alongside who may see it.
#[derive(Debug, Clone, Copy)]
pub struct Declared {
    /// YouTube's "Is this video made for kids?" — a statement under COPPA.
    pub kids: bool,
    /// YouTube's "altered or synthetic content" disclosure: the one that puts
    /// an "Altered or synthetic content" label under the video.
    pub ai: bool,
}

/// The `snippet` and `status` an insert carries.
///
/// Pulled out of [`upload`] so it can be tested. Both declarations are
/// statements about the video rather than display settings, so each must
/// carry exactly what the person chose and never a default this code invented.
fn insert_body(
    title: &str,
    description: &str,
    release: &Release,
    said: Declared,
) -> serde_json::Value {
    let mut status = serde_json::json!({
        // `madeForKids` is read-only; the declaration goes in this one.
        "selfDeclaredMadeForKids": said.kids,
        // Documented from 30 October 2024. `videos.list` does not reliably
        // read it back, so what was sent is the only record this app has —
        // which is why the finished row shows what it declared.
        "containsSyntheticMedia": said.ai,
    });
    match release {
        Release::Now(privacy) => {
            status["privacyStatus"] = privacy.as_str().into();
        }
        Release::At(when) => {
            // YouTube: publishAt "can be set only if the video's privacy
            // status is private and the video has never been published."
            // Sending it beside `public` is not an error, it is worse — the
            // video goes out at once and the schedule is silently dropped.
            status["privacyStatus"] = "private".into();
            status["publishAt"] = when.as_str().into();
        }
    }
    serde_json::json!({
        "snippet": { "title": tidy_title(title), "description": tidy_description(description) },
        "status": status,
    })
}

/// Told as the bytes go up, so the interface can draw a bar.
pub type Progress<'a> = &'a (dyn Fn(u64, u64) + Send + Sync);

/// A video that is now on YouTube.
pub struct Published {
    pub id: String,
    /// What YouTube actually made it, which is not always what was asked.
    ///
    /// While a Google Cloud project has not passed YouTube's API audit, every
    /// video uploaded through the API is forced to `private` however the
    /// request was written. Reading it back is the only way to tell someone
    /// that honestly instead of claiming their video went out public.
    pub privacy: String,
}

/// Put a video on the channel this token belongs to.
///
/// `said` carries the two declarations YouTube asks for — made for kids, and
/// altered or synthetic content — exactly as the person gave them.
pub async fn upload(
    access_token: &str,
    file: &Path,
    title: &str,
    description: &str,
    release: &Release,
    said: Declared,
    progress: Progress<'_>,
) -> Result<Published, String> {
    let mut handle = tokio::fs::File::open(file)
        .await
        .map_err(|err| format!("Could not open the video: {err}"))?;
    let total = handle
        .metadata()
        .await
        .map_err(|err| format!("Could not read the video: {err}"))?
        .len();
    if total == 0 {
        return Err("That video file is empty.".into());
    }
    let mime = mime_for(file);
    // Kept for the error message below, where saying which title went is the
    // difference between a diagnosable refusal and a guessing game.
    let sent_title = tidy_title(title);

    // Step one: open a resumable session. The upload address comes back in the
    // `Location` header.
    let metadata = insert_body(title, description, release, said);

    let opened = http()
        .post(START_URL)
        .bearer_auth(access_token)
        .header("X-Upload-Content-Type", mime)
        .header("X-Upload-Content-Length", total.to_string())
        .json(&metadata)
        .send()
        .await
        .map_err(|_| "Could not reach YouTube. Check the internet connection.".to_string())?;

    if !opened.status().is_success() {
        // Say which title went, so a title-shaped refusal is diagnosable
        // instead of a guessing game.
        let said = complaint(opened).await;
        if said.to_lowercase().contains("title") {
            return Err(format!("{said} (the title sent was {sent_title:?})"));
        }
        return Err(said);
    }
    let address = opened
        .headers()
        .get(reqwest::header::LOCATION)
        .and_then(|value| value.to_str().ok())
        .map(str::to_string)
        .ok_or_else(|| "YouTube did not say where to send the video.".to_string())?;

    // Step two: send the bytes. A chunk at a time, reading only that chunk, so
    // the memory this costs does not grow with the length of the film.
    //
    // No overall timeout on this client: a 100 MB upload on a slow line is a
    // long request and must not be cut off halfway. The connect timeout still
    // catches a dead network.
    let sender = reqwest::Client::builder()
        .https_only(true)
        .connect_timeout(std::time::Duration::from_secs(20))
        .user_agent(concat!("Throughline/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|_| "Could not start the upload.".to_string())?;

    let mut at = 0u64;
    let mut buffer = vec![0u8; CHUNK.min(total) as usize];
    progress(0, total);

    loop {
        let size = CHUNK.min(total - at) as usize;
        handle
            .seek(std::io::SeekFrom::Start(at))
            .await
            .map_err(|err| format!("Could not read the video: {err}"))?;
        handle
            .read_exact(&mut buffer[..size])
            .await
            .map_err(|err| format!("Could not read the video: {err}"))?;

        let last = at + size as u64;
        let response = sender
            .put(&address)
            .bearer_auth(access_token)
            .header(reqwest::header::CONTENT_TYPE, mime)
            .header(
                reqwest::header::CONTENT_RANGE,
                format!("bytes {at}-{}/{total}", last - 1),
            )
            .body(buffer[..size].to_vec())
            .send()
            .await
            .map_err(|_| "The upload was cut off. Check the internet connection.".to_string())?;

        // 308 is "resume incomplete": the chunk arrived, keep going. It is not
        // a success status as far as the HTTP client is concerned, so it has to
        // be recognised explicitly or a perfectly good upload reads as failed.
        if response.status().as_u16() == 308 {
            // Trust YouTube's own count over ours, so a partially-received
            // chunk is resent rather than skipped.
            let said = response
                .headers()
                .get(reqwest::header::RANGE)
                .and_then(|value| value.to_str().ok());
            let next = resume_from(said).unwrap_or(last);
            if next <= at {
                // Nothing moved. Retrying the same chunk against a server that
                // says it has the same bytes it had before is an endless loop,
                // so it stops here with something someone can act on.
                return Err(
                    "The upload stopped making progress. Try again in a moment.".into(),
                );
            }
            at = next;
            progress(at.min(total), total);
            if at >= total {
                return Err("YouTube took every byte but never confirmed the video.".into());
            }
            continue;
        }
        if !response.status().is_success() {
            return Err(complaint(response).await);
        }

        progress(total, total);
        #[derive(serde::Deserialize)]
        struct Video {
            id: String,
            #[serde(default)]
            status: Option<Status>,
        }
        #[derive(serde::Deserialize)]
        struct Status {
            #[serde(rename = "privacyStatus", default)]
            privacy_status: Option<String>,
        }
        let video: Video = response
            .json()
            .await
            .map_err(|_| "YouTube answered with something this app could not read.".to_string())?;
        let asked = match release {
            Release::Now(privacy) => privacy.as_str(),
            // A scheduled video is private until its moment, so private is
            // both what was asked for and what it should come back as.
            Release::At(_) => "private",
        };
        return Ok(Published {
            privacy: video
                .status
                .and_then(|status| status.privacy_status)
                .unwrap_or_else(|| asked.to_string()),
            id: video.id,
        });
    }
}

/// How many bytes YouTube says it has, from the `Range: bytes=0-N` it sends
/// back with a 308. The next chunk starts at N+1.
///
/// Takes the header's text rather than the response so the parsing can be
/// tested without a live upload session.
fn resume_from(range: Option<&str>) -> Option<u64> {
    let end = range?.rsplit('-').next()?;
    end.trim().parse::<u64>().ok().map(|last| last + 1)
}

/// A Google API error carries a readable `error.message`, which is safe to
/// show: it is the one thing that explains a refusal in words.
async fn complaint(response: reqwest::Response) -> String {
    let status = response.status().as_u16();
    #[derive(serde::Deserialize)]
    struct Envelope {
        error: Option<Inner>,
    }
    #[derive(serde::Deserialize)]
    struct Inner {
        message: Option<String>,
    }
    let said = response
        .json::<Envelope>()
        .await
        .ok()
        .and_then(|envelope| envelope.error)
        .and_then(|error| error.message);

    match said {
        Some(message) => message,
        None => format!("YouTube answered HTTP {status}."),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_mime_comes_off_the_extension() {
        assert_eq!(mime_for(Path::new("a.mp4")), "video/mp4");
        assert_eq!(mime_for(Path::new("A.MOV")), "video/quicktime");
        assert_eq!(mime_for(Path::new("a.unknown")), "video/*");
    }

    #[test]
    fn an_unknown_privacy_is_the_cautious_one() {
        assert_eq!(Privacy::parse("public").as_str(), "public");
        assert_eq!(Privacy::parse("unlisted").as_str(), "unlisted");
        assert_eq!(Privacy::parse("private").as_str(), "private");
        // Not "public": a typo must never publish something to the world.
        assert_eq!(Privacy::parse("Public").as_str(), "private");
        assert_eq!(Privacy::parse("").as_str(), "private");
    }

    #[test]
    fn a_title_is_made_acceptable_rather_than_refused() {
        assert_eq!(tidy_title("  A short  "), "A short");
        assert_eq!(tidy_title("a <b> c"), "a b c");
        assert_eq!(tidy_title("   "), "Untitled");
        assert_eq!(tidy_title(&"ក".repeat(200)).chars().count(), 100);
        // Khmer counts in characters like everything else.
        assert_eq!(tidy_title("របៀបសន្សំលុយ"), "របៀបសន្សំលុយ");
    }

    #[test]
    fn a_description_may_be_empty_but_not_enormous() {
        assert_eq!(tidy_description("  hello  "), "hello");
        assert_eq!(tidy_description(""), "");
        assert_eq!(tidy_description("<p>x</p>"), "px/p");
        assert_eq!(tidy_description(&"x".repeat(9000)).chars().count(), 5000);
    }

    #[test]
    fn the_resume_point_is_one_past_what_youtube_has() {
        assert_eq!(resume_from(Some("bytes=0-8388607")), Some(8_388_608));
        assert_eq!(resume_from(Some("bytes=0-0")), Some(1));
        // No header, or one that makes no sense: fall back to our own count.
        assert_eq!(resume_from(None), None);
        assert_eq!(resume_from(Some("bytes=*")), None);
        assert_eq!(resume_from(Some("")), None);
    }

    /// Both declarations must be exactly what was asked for, in the fields
    /// YouTube actually reads. `madeForKids` is read-only and setting it would
    /// silently do nothing; the kids answer goes in `selfDeclaredMadeForKids`
    /// and the AI one in `containsSyntheticMedia`. Every combination, because
    /// a pair of booleans is exactly where one gets wired to the other.
    #[test]
    fn both_declarations_are_carried_as_asked() {
        for kids in [true, false] {
            for ai in [true, false] {
                let body =
                    insert_body("T", "D", &Release::Now(Privacy::Public), Declared { kids, ai });
                assert_eq!(body["status"]["selfDeclaredMadeForKids"], kids, "kids={kids} ai={ai}");
                assert_eq!(body["status"]["containsSyntheticMedia"], ai, "kids={kids} ai={ai}");
                assert!(
                    body["status"].get("madeForKids").is_none(),
                    "madeForKids is read-only; sending it does nothing"
                );
            }
        }
    }

    #[test]
    fn the_insert_body_tidies_what_youtube_would_refuse() {
        let body = insert_body(
            &"ក".repeat(200),
            "a <b> c",
            &Release::Now(Privacy::Unlisted),
            Declared { kids: true, ai: true },
        );
        assert_eq!(body["snippet"]["title"].as_str().unwrap().chars().count(), 100);
        assert_eq!(body["snippet"]["description"], "a b c");
        assert_eq!(body["status"]["privacyStatus"], "unlisted");
    }

    /// A publish time only works on a private video — YouTube: publishAt
    /// "can be set only if the video's privacy status is private and the
    /// video has never been published." Sending it beside `public` is not
    /// refused, it is ignored, and the video goes out at once. So whatever
    /// privacy was chosen, a scheduled upload must go up private.
    #[test]
    fn a_scheduled_video_goes_up_private_whatever_was_chosen() {
        let body = insert_body(
            "T",
            "D",
            &Release::At("2030-01-02T15:04:05Z".into()),
            Declared { kids: true, ai: true },
        );
        assert_eq!(body["status"]["privacyStatus"], "private");
        assert_eq!(body["status"]["publishAt"], "2030-01-02T15:04:05Z");
        // The declarations still travel: scheduling changes when, not what.
        assert_eq!(body["status"]["selfDeclaredMadeForKids"], true);
        assert_eq!(body["status"]["containsSyntheticMedia"], true);
    }

    /// And an ordinary upload must carry no publish time at all, or YouTube
    /// would hold a video somebody asked to go out now.
    #[test]
    fn an_unscheduled_video_carries_no_publish_time() {
        for privacy in [Privacy::Public, Privacy::Unlisted, Privacy::Private] {
            let body = insert_body("T", "D", &Release::Now(privacy), Declared { kids: false, ai: false });
            assert!(
                body["status"].get("publishAt").is_none(),
                "{} carried a publish time",
                privacy.as_str()
            );
        }
    }

    /// The whole point of scheduling is that the video is *not* published
    /// yet. YouTube publishes a past time immediately, so one has to be
    /// refused here rather than sent and regretted.
    #[test]
    fn a_publish_time_that_has_gone_is_refused() {
        let now = 1_767_225_600_000; // 2026-01-01T00:00:00Z
        assert!(release_at(now - 1, now).is_err());
        assert!(release_at(now, now).is_err(), "this instant is not the future");
        assert!(release_at(0, now).is_err());
        assert!(release_at(-1, now).is_err());
        assert!(release_at(now + 1, now).is_ok());
    }

    /// Epoch milliseconds in, the exact string YouTube wants out: ISO 8601,
    /// UTC, no fraction. A page sends the instant; the time zone it was
    /// typed in is the page's business and never travels.
    #[test]
    fn a_publish_time_is_written_the_way_youtube_wants_it() {
        let now = 1_767_225_600_000; // 2026-01-01T00:00:00Z
        match release_at(1_767_312_245_000, now).unwrap() {
            Release::At(when) => assert_eq!(when, "2026-01-02T00:04:05Z"),
            Release::Now(_) => panic!("a scheduled release came back unscheduled"),
        }
        // Milliseconds are dropped, not rounded up into the next second.
        match release_at(1_767_312_245_999, now).unwrap() {
            Release::At(when) => assert_eq!(when, "2026-01-02T00:04:05Z"),
            Release::Now(_) => panic!("a scheduled release came back unscheduled"),
        }
    }

    #[test]
    fn chunks_are_the_size_google_asks_for() {
        assert_eq!(CHUNK % (256 * 1024), 0, "every chunk but the last must be a multiple of 256 KiB");
    }
}
