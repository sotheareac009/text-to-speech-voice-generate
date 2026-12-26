//! The second engine: the one that makes shorts, cartoons and pictures.
//!
//! It is a Node program in a folder of its own, `shorts-studio`. Starting it
//! used to take a terminal and three commands, and somebody who was only given
//! the code had no way to know them. Settings has a button instead, and this
//! is what the button does: get the newest code, install what is missing, and
//! start it.
//!
//! What is missing is decided by the engine's own `scripts/prepare.mjs`, so
//! that a terminal and this button always install the same things.
//!
//! An engine that somebody started in a terminal is left alone. It is seen to
//! be running, and it is never stopped from here.

use std::io::{BufRead, BufReader, Read};
use std::net::{Ipv4Addr, SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_dialog::DialogExt;

const PORT: u16 = 8787;
const FOLDER: &str = "shorts-studio";
/// The oldest Node the engine runs on. `prepare.mjs` says the same.
const NODE: u32 = 20;

#[derive(Default)]
pub struct Shorts {
    /// The engine, when it was started from here.
    child: Mutex<Option<Child>>,
    /// One job at a time: a second click must not start a second install.
    busy: Mutex<bool>,
}

/// What is remembered between two openings of the app.
#[derive(Serialize, Deserialize, Default)]
#[serde(default)]
struct Saved {
    folder: Option<PathBuf>,
    /// Start it with the app. Only after somebody has started it from here
    /// once: whoever runs it in a terminal does not want a second one.
    auto: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ShortsState {
    folder: Option<String>,
    /// Its parts have been put in place at least once.
    installed: bool,
    running: bool,
    /// Running, and started from here: only then can it be stopped from here.
    ours: bool,
    busy: bool,
    node: bool,
    claude: bool,
}

#[derive(Serialize, Clone)]
struct Done {
    ok: bool,
    error: String,
}

// ─────────────────────────────── finding things ───────────────────────────

fn data(app: &AppHandle) -> PathBuf {
    app.path().app_data_dir().unwrap_or_else(|_| std::env::temp_dir())
}

fn read_saved(app: &AppHandle) -> Saved {
    std::fs::read_to_string(data(app).join("shorts-engine.json"))
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

fn save(app: &AppHandle, saved: &Saved) -> Result<(), String> {
    let folder = data(app);
    std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    let text = serde_json::to_string_pretty(saved).map_err(|e| e.to_string())?;
    std::fs::write(folder.join("shorts-engine.json"), text).map_err(|e| e.to_string())
}

fn is_engine(folder: &Path) -> bool {
    folder.join("package.json").is_file()
        && folder.join("server").join("index.ts").is_file()
        && folder.join("kit").join("cartoon").is_dir()
}

/// The engine in the folder somebody chose: that folder, or one inside it.
fn engine_in(folder: &Path) -> Option<PathBuf> {
    [folder.to_path_buf(), folder.join(FOLDER)].into_iter().find(|f| is_engine(f))
}

/// The folder that was chosen, or the one beside the code this was built from.
fn find_folder(app: &AppHandle) -> Option<PathBuf> {
    let beside = Path::new(env!("CARGO_MANIFEST_DIR")).ancestors().nth(2).map(|up| up.join(FOLDER));
    read_saved(app).folder.into_iter().chain(beside).find(|f| is_engine(f))
}

fn home() -> PathBuf {
    std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" }).map(PathBuf::from).unwrap_or_default()
}

/// Where programs are looked for. An app opened from Finder is given almost no
/// PATH, and one that was already open does not see what was just installed.
fn places() -> Vec<PathBuf> {
    let home = home();
    let mut all: Vec<PathBuf> = Vec::new();
    #[cfg(windows)]
    {
        for (var, rest) in [
            ("ProgramFiles", "nodejs"),
            ("LOCALAPPDATA", "Programs\\nodejs"),
            ("ProgramFiles", "Git\\cmd"),
            ("LOCALAPPDATA", "Programs\\Git\\cmd"),
            ("LOCALAPPDATA", "Microsoft\\WinGet\\Links"),
            ("APPDATA", "npm"),
        ] {
            if let Some(base) = std::env::var_os(var) {
                all.push(PathBuf::from(base).join(rest));
            }
        }
    }
    #[cfg(not(windows))]
    {
        // The plain ffmpeg from Homebrew cannot draw captions, so this one is first.
        for place in ["/opt/homebrew/opt/ffmpeg@7/bin", "/usr/local/opt/ffmpeg@7/bin", "/opt/homebrew/bin", "/usr/local/bin"] {
            all.push(place.into());
        }
        all.push(home.join(".volta/bin"));
        if let Ok(versions) = std::fs::read_dir(home.join(".nvm/versions/node")) {
            all.extend(versions.flatten().map(|one| one.path().join("bin")));
        }
    }
    all.push(home.join(".local").join("bin"));
    if let Some(path) = std::env::var_os("PATH") {
        all.extend(std::env::split_paths(&path));
    }
    all
}

fn command(program: impl AsRef<std::ffi::OsStr>) -> Command {
    #[allow(unused_mut)]
    let mut command = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // No black window for each of them.
        command.creation_flags(0x0800_0000);
    }
    command.stdin(Stdio::null());
    command
}

fn major(version: &str) -> Option<u32> {
    version.trim().trim_start_matches('v').split('.').next()?.parse().ok()
}

/// A Node that is new enough. Asked and not assumed: an old one is common.
fn find_node() -> Option<PathBuf> {
    let name = if cfg!(windows) { "node.exe" } else { "node" };
    places().into_iter().map(|place| place.join(name)).filter(|node| node.is_file()).find(|node| {
        command(node)
            .arg("--version")
            .output()
            .ok()
            .and_then(|out| major(&String::from_utf8_lossy(&out.stdout)))
            .is_some_and(|version| version >= NODE)
    })
}

fn has_claude() -> bool {
    let names: &[&str] = if cfg!(windows) { &["claude.exe", "claude.cmd"] } else { &["claude"] };
    places().iter().any(|place| names.iter().any(|name| place.join(name).is_file()))
}

fn up() -> bool {
    TcpStream::connect_timeout(&SocketAddr::from((Ipv4Addr::LOCALHOST, PORT)), Duration::from_millis(400)).is_ok()
}

fn is_ours(app: &AppHandle) -> bool {
    let shorts = app.state::<Shorts>();
    let mut child = shorts.child.lock().unwrap();
    match child.as_mut().map(|one| one.try_wait()) {
        Some(Ok(None)) => true,
        _ => {
            *child = None;
            false
        }
    }
}

// ──────────────────────────────── doing things ────────────────────────────

fn say(app: &AppHandle, line: &str) {
    println!("[shorts] {line}");
    let _ = app.emit("shorts-engine", line);
}

fn pump(app: &AppHandle, from: impl Read) -> String {
    let mut all = String::new();
    for line in BufReader::new(from).split(b'\n').map_while(Result::ok) {
        let line = String::from_utf8_lossy(&line);
        let line = line.trim();
        if !line.is_empty() {
            say(app, line);
            all.push_str(line);
            all.push('\n');
        }
    }
    all
}

/// Run one step and show what it says. Gives back whether it worked, and its words.
fn run(app: &AppHandle, step: &mut Command) -> Result<(bool, String), String> {
    let mut child = step.stdout(Stdio::piped()).stderr(Stdio::piped()).spawn().map_err(|e| e.to_string())?;
    let (out, err) = (child.stdout.take(), child.stderr.take());
    let words = std::thread::scope(|both| {
        let out = both.spawn(|| out.map(|from| pump(app, from)).unwrap_or_default());
        let err = err.map(|from| pump(app, from)).unwrap_or_default();
        out.join().unwrap_or_default() + &err
    });
    Ok((child.wait().map_err(|e| e.to_string())?.success(), words))
}

/// The tools the engine calls by name are found the same way as Node is.
fn with_path(step: &mut Command, node: &Path) {
    let all = node.parent().map(Path::to_path_buf).into_iter().chain(places());
    if let Ok(path) = std::env::join_paths(all) {
        step.env("PATH", path);
    }
    step.env("NO_COLOR", "1");
}

fn install_node(app: &AppHandle) -> Result<PathBuf, String> {
    const BY_HAND: &str = "Node could not be installed for you. Get it from nodejs.org, install it, then press Install again.";
    say(app, "Installing Node. Say yes if the computer asks.");
    let mut step;
    #[cfg(windows)]
    {
        step = command("winget");
        step.args(["install", "--id", "OpenJS.NodeJS.LTS", "--exact", "--source", "winget"]);
        step.args(["--accept-package-agreements", "--accept-source-agreements", "--disable-interactivity"]);
    }
    #[cfg(not(windows))]
    {
        let brew = ["/opt/homebrew/bin/brew", "/usr/local/bin/brew"].into_iter().find(|b| Path::new(b).exists()).ok_or(BY_HAND)?;
        step = command(brew);
        step.args(["install", "node"]);
    }
    // What it says about itself is not the test: is there a Node now?
    let _ = run(app, &mut step);
    find_node().ok_or_else(|| BY_HAND.into())
}

/// The newest code. Without it the engine still starts, as the version it was.
fn update(app: &AppHandle, folder: &Path, node: &Path) {
    if !folder.join(".git").exists() {
        return;
    }
    let git = |args: &[&str]| {
        let mut step = command("git");
        with_path(&mut step, node);
        // There is nobody at a prompt to answer it.
        step.current_dir(folder).args(args).env("GIT_TERMINAL_PROMPT", "0").env("GIT_SSH_COMMAND", "ssh -o BatchMode=yes");
        run(app, &mut step).unwrap_or((false, String::new()))
    };
    say(app, "Looking for a newer version.");
    let (mut ok, words) = git(&["pull", "--ff-only"]);
    // npm writes these two itself, and that must not hold an update back.
    if !ok && words.contains("package-lock.json") {
        git(&["checkout", "--", "package-lock.json", "kit/cartoon/package-lock.json"]);
        ok = git(&["pull", "--ff-only"]).0;
    }
    if !ok {
        say(app, "Could not update. Going on with the version that is here.");
    }
}

fn last_lines(file: &Path, count: usize) -> String {
    let text = std::fs::read(file).map(|b| String::from_utf8_lossy(&b).into_owned()).unwrap_or_default();
    let lines: Vec<&str> = text.lines().filter(|l| !l.trim().is_empty()).collect();
    lines[lines.len().saturating_sub(count)..].join("\n")
}

fn start(app: &AppHandle, folder: &Path, node: &Path) -> Result<(), String> {
    say(app, "Starting the engine.");
    // A file and not a pipe, for the reason given on `spawn_engine` in lib.rs.
    let log = data(app).join("shorts-engine.log");
    let _ = std::fs::create_dir_all(data(app));
    let out = std::fs::File::create(&log).map_err(|e| e.to_string())?;
    let err = out.try_clone().map_err(|e| e.to_string())?;
    let mut step = command(node);
    with_path(&mut step, node);
    step.args(["--import", "tsx", "server/index.ts"]).current_dir(folder).env("PORT", PORT.to_string()).stdout(out).stderr(err);
    let child = step.spawn().map_err(|e| format!("The engine could not be started ({e})."))?;
    *app.state::<Shorts>().child.lock().unwrap() = Some(child);

    let since = Instant::now();
    while since.elapsed() < Duration::from_secs(90) {
        std::thread::sleep(Duration::from_millis(500));
        if !is_ours(app) {
            return Err(format!("The engine stopped as soon as it started.\n{}", last_lines(&log, 6)));
        }
        if up() {
            say(app, "Ready.");
            return Ok(());
        }
    }
    stop(app);
    Err(format!("The engine did not get ready.\n{}", last_lines(&log, 6)))
}

/// Stop the engine, when it was started from here. Its browsers go with it.
pub fn stop(app: &AppHandle) {
    let Some(mut child) = app.state::<Shorts>().child.lock().unwrap().take() else { return };
    let id = child.id().to_string();
    #[cfg(windows)]
    let _ = command("taskkill").args(["/PID", &id, "/T", "/F"]).stdout(Stdio::null()).stderr(Stdio::null()).status();
    #[cfg(not(windows))]
    let _ = command("kill").args(["-TERM", &id]).status();
    let since = Instant::now();
    while since.elapsed() < Duration::from_secs(4) {
        if !matches!(child.try_wait(), Ok(None)) {
            return;
        }
        std::thread::sleep(Duration::from_millis(100));
    }
    let _ = child.kill();
    let _ = child.wait();
}

fn work(app: &AppHandle, newest: bool) -> Result<(), String> {
    let folder = find_folder(app).ok_or("Choose the shorts-studio folder first.")?;
    if is_ours(app) {
        if !newest {
            return Ok(());
        }
        say(app, "Stopping the engine.");
        stop(app);
    } else if up() {
        return Err("The engine is already running in another window. Close that window first.".into());
    }
    let node = match find_node() {
        Some(node) => node,
        None => install_node(app)?,
    };
    if newest {
        update(app, &folder, &node);
    }
    let prepare = folder.join("scripts").join("prepare.mjs");
    if !prepare.is_file() {
        return Err("This copy of shorts-studio is too old, and it could not be updated. Get the newest one, then press Install again.".into());
    }
    say(app, "Checking the parts it needs.");
    let mut step = command(&node);
    with_path(&mut step, &node);
    let (ok, words) = run(app, step.arg(&prepare).current_dir(&folder))?;
    if !ok {
        return Err(words.lines().last().unwrap_or("The parts could not be installed.").to_owned());
    }
    start(app, &folder, &node)?;
    save(app, &Saved { folder: Some(folder), auto: true })
}

fn begin(app: &AppHandle, newest: bool) -> Result<(), String> {
    {
        let shorts = app.state::<Shorts>();
        let mut busy = shorts.busy.lock().unwrap();
        if *busy {
            return Err("It is already being installed or started. Let it finish first.".into());
        }
        *busy = true;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        let result = work(&app, newest);
        *app.state::<Shorts>().busy.lock().unwrap() = false;
        let _ = app.emit("shorts-engine-done", Done { ok: result.is_ok(), error: result.err().unwrap_or_default() });
    });
    Ok(())
}

/// With the app, for somebody who has started it from Settings before.
pub fn auto_start(app: &AppHandle) {
    if read_saved(app).auto && !up() {
        let _ = begin(app, false);
    }
}

// ────────────────────────────── what Settings asks ────────────────────────

#[tauri::command]
pub async fn shorts_engine_state(app: AppHandle) -> ShortsState {
    let folder = find_folder(&app);
    let ours = is_ours(&app);
    ShortsState {
        installed: folder.as_ref().is_some_and(|f| {
            f.join("node_modules").join(".prepared").is_file()
                && f.join("kit").join("cartoon").join("node_modules").join(".prepared").is_file()
        }),
        folder: folder.map(|f| f.to_string_lossy().into_owned()),
        running: up(),
        ours,
        busy: *app.state::<Shorts>().busy.lock().unwrap(),
        node: find_node().is_some(),
        claude: has_claude(),
    }
}

/// Install what is missing and start it. `newest` gets the newest code first.
#[tauri::command]
pub fn shorts_engine_start(app: AppHandle, newest: bool) -> Result<(), String> {
    begin(&app, newest)
}

/// Stop it, and do not start it with the app any more.
#[tauri::command]
pub async fn shorts_engine_stop(app: AppHandle) -> Result<(), String> {
    if *app.state::<Shorts>().busy.lock().unwrap() {
        return Err("It is being installed or started. Let it finish first.".into());
    }
    stop(&app);
    save(&app, &Saved { auto: false, ..read_saved(&app) })
}

/// `false` is a cancel.
#[tauri::command]
pub async fn shorts_engine_folder(app: AppHandle) -> Result<bool, String> {
    let Some(picked) = app.dialog().file().set_title("Choose the shorts-studio folder").blocking_pick_folder() else {
        return Ok(false);
    };
    let picked = picked.into_path().map_err(|e| e.to_string())?;
    let folder = engine_in(&picked).ok_or("That is not the shorts-studio folder. Choose the folder with that name.")?;
    save(&app, &Saved { folder: Some(folder), ..read_saved(&app) })?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_a_node_version() {
        assert_eq!(major("v26.8.1\n"), Some(26));
        assert_eq!(major("18.0.0"), Some(18));
        assert_eq!(major(""), None);
    }

    #[test]
    fn finds_the_engine_in_the_folder_or_the_one_around_it() {
        let around = std::env::temp_dir().join(format!("shorts-folder-{}", std::process::id()));
        let engine = around.join(FOLDER);
        std::fs::create_dir_all(engine.join("server")).unwrap();
        std::fs::create_dir_all(engine.join("kit/cartoon")).unwrap();
        assert_eq!(engine_in(&around), None);
        std::fs::write(engine.join("package.json"), "{}").unwrap();
        std::fs::write(engine.join("server/index.ts"), "").unwrap();
        assert_eq!(engine_in(&engine), Some(engine.clone()));
        assert_eq!(engine_in(&around), Some(engine.clone()));
        std::fs::remove_dir_all(&around).unwrap();
    }
}
