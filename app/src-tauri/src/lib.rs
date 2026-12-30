//! Connects the screen to the core. The same code runs on Mac, Windows, Linux, iPhone and Android.
mod github;
#[cfg(any(target_os = "macos", target_os = "ios", target_os = "linux"))]
mod player;

use github::{GitHub, Token};
use linewright_core::{library::{Item, Library, Note, Text}, sync, Result};
use std::{fs, path::{Path, PathBuf}, sync::Mutex};
use tauri::{ipc::{InvokeBody, Request}, AppHandle, Manager, State};

pub struct App { lib: Library, data: PathBuf, sync: Mutex<()> }
type S<'a> = State<'a, App>;
fn err(e: impl std::fmt::Display) -> String { e.to_string() }

#[derive(serde::Serialize)]
struct Info { root: String, os: &'static str, mobile: bool, test: Option<String>, player: Option<String> }

#[tauri::command]
fn info(s: S) -> Info {
    #[cfg(any(target_os = "macos", target_os = "ios", target_os = "linux"))]
    let player = player::start();
    #[cfg(not(any(target_os = "macos", target_os = "ios", target_os = "linux")))]
    let player = None;
    Info { root: s.lib.root.to_string_lossy().into(), os: std::env::consts::OS, mobile: cfg!(mobile), test: if cfg!(debug_assertions) { std::env::var("LINEWRIGHT_SELFTEST").ok() } else { None }, player }
}
/// Open tabs, text size and so on. Kept here rather than in the page so tests never touch the real ones.
#[tauri::command(async)]
fn settings(s: S) -> String { fs::read_to_string(s.data.join("settings.json")).unwrap_or_default() }
#[tauri::command(async)]
fn save_settings(s: S, text: String) -> Result<()> { put(&s, "settings", text.as_bytes()) }
/// Called once everything is saved.
#[tauri::command]
fn quit(app: AppHandle) { app.exit(0) }
#[tauri::command(async)]
fn tree(s: S) -> Vec<Item> { s.lib.tree() }
#[tauri::command(async)]
fn read(s: S, path: String) -> Result<Note> { s.lib.read(&path) }
#[tauri::command(async)]
fn texts(s: S) -> Vec<Text> { s.lib.texts() }
#[tauri::command(async)]
fn stamp(s: S, path: String) -> Result<String> { s.lib.stamp(&path) }
#[tauri::command(async)]
fn write(s: S, path: String, text: String, crlf: bool, seen: String, force: bool) -> Result<String> { s.lib.write(&path, &text, crlf, &seen, force) }
#[tauri::command(async)]
fn new_entry(s: S, dir: String, taken: Vec<String>) -> Result<String> { s.lib.new_entry(&dir, &taken) }
#[tauri::command(async)]
fn new_folder(s: S, dir: String, name: String) -> Result<String> { s.lib.new_folder(&dir, &name) }
#[tauri::command(async)]
fn rename(s: S, path: String, name: String) -> Result<String> { s.lib.rename(&path, &name) }
#[tauri::command(async)]
fn move_to(s: S, path: String, dir: String) -> Result<String> { s.lib.move_to(&path, &dir) }
/// The file's bytes are the request body; its name comes in a header.
#[tauri::command(async)]
fn attach(s: S, request: Request<'_>) -> Result<String> {
    let InvokeBody::Raw(data) = request.body() else { return Err("No file".into()) };
    let name = request.headers().get("name").and_then(|v| v.to_str().ok()).unwrap_or("");
    // Sent as hex because headers hold only plain letters.
    let bytes: Vec<u8> = (0..name.len() / 2).filter_map(|i| u8::from_str_radix(name.get(i * 2..i * 2 + 2)?, 16).ok()).collect();
    s.lib.attach(&String::from_utf8_lossy(&bytes), data)
}

fn discard_file(app: &App, file: &Path) -> Result<()> {
    #[cfg(desktop)]
    if std::env::var_os("LINEWRIGHT_HOME").is_none() { return trash::delete(file).map_err(err); }
    let rel = file.strip_prefix(&app.lib.root).map_err(err)?.components().map(|c| c.as_os_str().to_string_lossy().into_owned()).collect::<Vec<_>>().join("/");
    app.lib.hide(&rel)
}
#[tauri::command(async)]
fn discard(s: S, path: String) -> Result<()> { discard_file(&s, &s.lib.full(&path)?) }

#[tauri::command(async)]
fn reveal(app: AppHandle, s: S, path: String) -> Result<()> {
    use tauri_plugin_opener::OpenerExt;
    app.opener().reveal_item_in_dir(s.lib.full(&path)?).map_err(err)
}

// MARK: GitHub

fn load(s: &App) -> sync::State { fs::read(s.data.join("sync.json")).ok().and_then(|d| serde_json::from_slice(&d).ok()).unwrap_or_default() }
fn put(s: &App, name: &str, data: &[u8]) -> Result<()> {
    static ONE: Mutex<()> = Mutex::new(());
    let _one = ONE.lock().unwrap_or_else(|e| e.into_inner());
    fs::create_dir_all(&s.data).map_err(err)?;
    let tmp = s.data.join(format!("{name}.tmp"));
    fs::write(&tmp, data).map_err(err)?;
    fs::rename(tmp, s.data.join(format!("{name}.json"))).map_err(err)
}
fn store(s: &App, st: &sync::State) -> Result<()> { put(s, "sync", &serde_json::to_vec(st).map_err(err)?) }
#[derive(serde::Serialize)]
struct Link { repo: Option<String>, suggested: Option<String>, signed_in: bool }
#[tauri::command(async)]
fn github_state(s: S) -> Link {
    let repo = Some(load(&s).repo).filter(|r| !r.is_empty());
    // Set up earlier by the Mac-only version, which used git.
    let suggested = fs::read_to_string(s.lib.root.join(".git/config")).ok().and_then(|c| c.lines().find_map(|l| l.trim().strip_prefix("url = ").and_then(sync::repo_name)));
    Link { repo, suggested, signed_in: Token::find(&s.data).is_some() }
}
#[tauri::command(async)]
fn github_sign_in(s: S, token: String) -> Result<()> {
    let token = token.trim();
    if token.is_empty() || token.chars().any(|c| !c.is_ascii_graphic()) { return Err("That doesn’t look like an access token.".into()); }
    GitHub::new(Token::new(token)).check()?;
    Token::new(token).save(&s.data)
}
#[tauri::command(async)]
fn github_look_up(s: S, repo: String) -> Result<sync::Repo> { sync::look_up(&GitHub::signed_in(&s.data)?, &sync::repo_name(&repo).ok_or("That isn’t a GitHub address. It should look like https://github.com/you/notes")?) }
#[tauri::command(async)]
fn github_create(s: S, name: String) -> Result<sync::Repo> { sync::create(&GitHub::signed_in(&s.data)?, name.trim()) }
#[tauri::command(async)]
fn github_connect(s: S, repo: String) -> Result<()> {
    let _one = s.sync.lock().unwrap_or_else(|e| e.into_inner());
    let mut st = load(&s);
    if st.repo != repo { st = sync::State { repo, ..Default::default() }; }
    store(&s, &st)
}
#[tauri::command(async)]
fn github_sync(s: S) -> Result<sync::Outcome> {
    let _one = s.sync.lock().unwrap_or_else(|e| e.into_inner());
    let mut st = load(&s);
    if st.repo.is_empty() { return Err("No GitHub repository is connected yet.".into()); }
    let r = sync::sync(&GitHub::signed_in(&s.data)?, &s.lib.root, &mut st, &|f| discard_file(&s, f))?;
    store(&s, &st)?;
    Ok(r)
}

/// Test results go to the terminal.
#[tauri::command]
fn test_log(line: String, done: Option<i32>) {
    if cfg!(debug_assertions) { println!("{line}"); if let Some(c) = done { std::process::exit(c) } }
}

#[cfg(target_os = "macos")]
fn menu(app: &AppHandle) -> tauri::Result<tauri::menu::Menu<tauri::Wry>> {
    use tauri::menu::{MenuBuilder, MenuItemBuilder, SubmenuBuilder};
    let it = |id: &str, title: &str, key: &str| MenuItemBuilder::with_id(id, title).accelerator(key).build(app);
    let main = SubmenuBuilder::new(app, "Linewright").about(None).separator().items(&[&it("settings", "Settings…", "Cmd+,")?]).separator().services().separator().hide().hide_others().show_all().separator().items(&[&it("quit", "Quit Linewright", "Cmd+Q")?]).build()?;
    let file = SubmenuBuilder::new(app, "File").items(&[&it("new", "New Entry", "Cmd+N")?, &it("folder", "New Folder…", "Cmd+Shift+N")?]).separator()
        .items(&[&it("close", "Close Tab", "Cmd+W")?, &it("reopen", "Reopen Closed Tab", "Cmd+Shift+T")?]).separator().items(&[&it("sync", "Sync with GitHub", "Cmd+Shift+Y")?]).text("connect", "Choose GitHub Repository…").build()?;
    let edit = SubmenuBuilder::new(app, "Edit").items(&[&it("undo", "Undo", "Cmd+Z")?, &it("redo", "Redo", "Cmd+Shift+Z")?]).separator().cut().copy().paste().select_all().separator()
        .items(&[&it("find", "Find and Replace…", "Cmd+F")?, &it("searchall", "Search…", "Cmd+Shift+F")?, &it("media", "Insert Picture or Media…", "Cmd+Shift+I")?]).build()?;
    let view = SubmenuBuilder::new(app, "View").items(&[&it("home", "Home", "Cmd+Shift+H")?, &it("preview", "Preview", "Cmd+Shift+P")?, &it("files", "Show or Hide Sidebar", "Cmd+Ctrl+S")?]).separator().items(&[&it("larger", "Larger Text", "Cmd+=")?, &it("smaller", "Smaller Text", "Cmd+-")?, &it("size", "Default Size", "Cmd+0")?]).separator().fullscreen().build()?;
    let window = SubmenuBuilder::new(app, "Window").minimize().build()?;
    MenuBuilder::new(app).items(&[&main, &file, &edit, &view, &window]).build()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let b = tauri::Builder::default().plugin(tauri_plugin_opener::init());
    #[cfg(target_os = "macos")]
    let b = b.menu(menu).on_menu_event(|app, e| { use tauri::Emitter; let _ = app.emit("menu", e.id().0.clone()); });
    b.setup(|app| {
        let p = app.path();
        let (root, data) = match std::env::var_os("LINEWRIGHT_HOME").filter(|_| cfg!(debug_assertions)) {
            Some(h) => (PathBuf::from(&h).join("Entries"), PathBuf::from(&h).join("Support")),
            // On iPhone the app's Documents folder shows in the Files app. Android keeps notes in the app's private storage.
            None => (if cfg!(target_os = "ios") { p.document_dir()? } else if cfg!(target_os = "android") { p.app_data_dir()?.join("notes") } else { p.document_dir().or_else(|_| p.home_dir().map(|h| h.join("Documents")))?.join("Linewright") }, p.app_data_dir()?.join("state")),
        };
        fs::create_dir_all(&root)?;
        app.asset_protocol_scope().allow_directory(&root, true)?;
        #[cfg(all(desktop, debug_assertions))]
        if let Some((w, h)) = std::env::var("LINEWRIGHT_SIZE").ok().as_deref().and_then(|s| s.split_once('x')).and_then(|(w, h)| Some((w.parse().ok()?, h.parse().ok()?))) {
            app.get_webview_window("main").unwrap().set_size(tauri::LogicalSize::<f64>::new(w, h))?;
        }
        app.manage(App { lib: Library::new(root), data, sync: Mutex::new(()) });
        Ok(())
    })
    .invoke_handler(tauri::generate_handler![info, settings, save_settings, quit, tree, read, texts, stamp, write, new_entry, new_folder, rename, move_to, attach, discard, reveal, github_state, github_sign_in, github_look_up, github_create, github_connect, github_sync, test_log])
    .run(tauri::generate_context!())
    .expect("Linewright couldn’t start");
}
