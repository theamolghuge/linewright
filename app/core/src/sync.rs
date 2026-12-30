//! Keeps the writing folder in step with a GitHub repository through GitHub's web API, so it works on phones, which have no git.
//! Nothing is force-pushed. When a note changed on both sides, both versions are kept.
use crate::{blob_id, library::{safe, valid_name}, text, write_atomic, Result};
use base64::{engine::general_purpose::STANDARD as B64, Engine};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{collections::{BTreeMap, BTreeSet}, fs, path::{Path, PathBuf}};
use unicode_normalization::UnicodeNormalization;

pub struct Reply { pub status: u16, pub body: Vec<u8> }
/// Sends a request to api.github.com. Tests put a pretend GitHub here.
pub trait Api { fn send(&self, method: &str, path: &str, body: Option<&Value>, raw: bool) -> Result<Reply>; }

/// What both sides had after the last sync. Comparing with it shows which side changed.
#[derive(Serialize, Deserialize, Default, Clone, Debug)]
pub struct State { pub repo: String, pub base: BTreeMap<String, String> }

#[derive(Serialize, Default, Debug, PartialEq)]
pub struct Outcome { pub copies: Vec<String>, pub skipped: Vec<String>, pub sent: usize, pub received: usize }

const LIMIT: u64 = 100_000_000;

/// Accepts a page address, an SSH address or "name/repo"; gives "name/repo".
pub fn repo_name(s: &str) -> Option<String> {
    let mut t = s.trim();
    for p in ["https://", "http://", "www.", "git@", "github.com/", "github.com:"] { t = t.strip_prefix(p).unwrap_or(t); }
    let t = t.trim_end_matches('/'); let t = t.strip_suffix(".git").unwrap_or(t);
    let (a, b) = t.split_once('/')?;
    let ok = |s: &str, extra: &str| !s.is_empty() && !s.starts_with('.') && s.chars().all(|c| c.is_ascii_alphanumeric() || extra.contains(c));
    (ok(a, "-") && ok(b, "-._")).then(|| format!("{a}/{b}"))
}

fn explain(status: u16, body: &[u8]) -> String {
    let v: Value = serde_json::from_slice(body).unwrap_or_default();
    let m = v["message"].as_str().unwrap_or("");
    match status {
        401 => "GitHub didn’t accept the sign-in. Connect again with a new access token.".into(),
        403 | 429 if m.to_lowercase().contains("rate limit") => "GitHub is asking for a pause. Try again in a few minutes.".into(),
        403 => format!("GitHub refused: {m}. The access token needs permission to read and write this repository’s contents."),
        404 => "That repository wasn’t found, or your sign-in can’t open it.".into(),
        _ => format!("GitHub answered with an error ({status}): {m}"),
    }
}
fn ok(r: Reply) -> Result<Value> { if r.status < 300 { serde_json::from_slice(&r.body).map_err(text) } else { Err(explain(r.status, &r.body)) } }
fn encode(path: &str) -> String { path.bytes().map(|b| if b.is_ascii_alphanumeric() || b"/-._~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect() }

#[derive(Serialize, Debug)]
pub struct Repo { pub name: String, pub private: bool }

pub fn look_up(api: &dyn Api, repo: &str) -> Result<Repo> {
    let v = ok(api.send("GET", &format!("/repos/{repo}"), None, false)?)?;
    if v["permissions"]["push"] == json!(false) { return Err("Your sign-in can read that repository but not change it.".into()); }
    Ok(Repo { name: v["full_name"].as_str().unwrap_or(repo).into(), private: v["private"] == json!(true) })
}
pub fn create(api: &dyn Api, name: &str) -> Result<Repo> {
    let r = api.send("POST", "/user/repos", Some(&json!({ "name": name, "private": true, "description": "My writing" })), false)?;
    if r.status == 422 { return Err(format!("You already have a repository called “{name}”, or the name can’t be used.")); }
    let v = ok(r)?;
    Ok(Repo { name: v["full_name"].as_str().ok_or("GitHub gave an unexpected answer.")?.into(), private: v["private"] == json!(true) })
}

struct Local { id: String, file: PathBuf }

/// Every file except hidden ones. macOS can spell accents two ways, so names are compared in one spelling.
fn scan(root: &Path) -> Result<BTreeMap<String, Local>> {
    fn walk(dir: &Path, at: &str, out: &mut BTreeMap<String, Local>) -> Result<()> {
        for e in fs::read_dir(dir).map_err(text)? {
            let e = e.map_err(text)?;
            let Ok(name) = e.file_name().into_string() else { continue };
            if name.starts_with('.') || name == "Thumbs.db" || name == "desktop.ini" { continue }
            let path = if at.is_empty() { name.nfc().collect() } else { format!("{at}/{}", name.nfc().collect::<String>()) };
            let kind = e.file_type().map_err(text)?;
            if kind.is_dir() { walk(&e.path(), &path, out)?; continue }
            if !kind.is_file() { continue }
            if e.metadata().map_err(text)?.len() > LIMIT { return Err(format!("“{path}” is over 100 MB, which GitHub doesn’t accept. Move it out of your writing folder, then sync again.")); }
            // An unreadable file must stop the sync, or it would look deleted.
            let data = fs::read(e.path()).map_err(|x| format!("Couldn’t read “{path}”: {x}"))?;
            out.insert(path, Local { id: blob_id(&data), file: e.path() });
        }
        Ok(())
    }
    let mut out = BTreeMap::new();
    if root.exists() { walk(root, "", &mut out)?; }
    Ok(out)
}

struct Remote { branch: String, head: Option<String>, files: BTreeMap<String, String> }

fn remote(api: &dyn Api, repo: &str) -> Result<Remote> {
    let info = ok(api.send("GET", &format!("/repos/{repo}"), None, false)?)?;
    let branch = info["default_branch"].as_str().unwrap_or("main").to_string();
    let r = api.send("GET", &format!("/repos/{repo}/git/ref/heads/{}", encode(&branch)), None, false)?;
    if r.status == 404 || r.status == 409 { return Ok(Remote { branch, head: None, files: BTreeMap::new() }); } // Nothing in it yet.
    let head = ok(r)?["object"]["sha"].as_str().ok_or("GitHub gave an unexpected answer.")?.to_string();
    let t = ok(api.send("GET", &format!("/repos/{repo}/git/trees/{head}?recursive=1"), None, false)?)?;
    if t["truncated"] == json!(true) { return Err("That repository has too many files to sync.".into()); }
    let mut files = BTreeMap::new();
    for e in t["tree"].as_array().ok_or("GitHub gave an unexpected answer.")? {
        let (Some(p), Some(sha)) = (e["path"].as_str(), e["sha"].as_str()) else { continue };
        // Links, nested repositories and hidden files stay on GitHub untouched.
        if e["type"] == "blob" && e["mode"] != "120000" && !p.split('/').any(|s| s.starts_with('.')) { files.insert(p.to_string(), sha.to_string()); }
    }
    Ok(Remote { branch, head: Some(head), files })
}

fn download(api: &dyn Api, repo: &str, id: &str) -> Result<Vec<u8>> {
    let r = api.send("GET", &format!("/repos/{repo}/git/blobs/{id}"), None, true)?;
    if r.status >= 300 { return Err(explain(r.status, &r.body)); }
    if blob_id(&r.body) != id { return Err("A file from GitHub arrived damaged. Try again.".into()); }
    Ok(r.body)
}

/// `discard` puts a local file in the Trash.
pub fn sync(api: &dyn Api, root: &Path, state: &mut State, discard: &dyn Fn(&Path) -> Result<()>) -> Result<Outcome> {
    let mut o = Outcome::default();
    for _ in 0..4 {
        if once(api, root, state, discard, &mut o)? { o.copies.sort(); o.copies.dedup(); o.skipped.sort(); o.skipped.dedup(); return Ok(o); }
    }
    Err("Your notes or the repository kept changing during the sync. Try again.".into())
}

/// Returns false when something moved underneath and it should start again.
fn once(api: &dyn Api, root: &Path, state: &mut State, discard: &dyn Fn(&Path) -> Result<()>, o: &mut Outcome) -> Result<bool> {
    let repo = state.repo.clone();
    let mut local = scan(root)?;
    let there = remote(api, &repo)?;
    // An empty folder means a new device or lost files, never a wish to delete everything.
    if local.is_empty() || there.files.is_empty() { state.base.clear(); }
    let base = &state.base;

    let paths: BTreeSet<String> = base.keys().chain(local.keys()).chain(there.files.keys()).cloned().collect();
    let mut fold: BTreeMap<String, Vec<&String>> = BTreeMap::new();
    for p in local.keys().chain(there.files.keys()) { let v = fold.entry(p.to_lowercase()).or_default(); if !v.contains(&p) { v.push(p) } }
    let clash: BTreeSet<String> = fold.values().filter(|v| v.len() > 1).flatten().map(|s| s.to_string()).collect();

    let (mut up, mut remove, mut skipped) = (BTreeSet::new(), BTreeSet::new(), BTreeSet::new());
    for p in &paths {
        let (b, l, r) = (base.get(p), local.get(p).map(|x| &x.id), there.files.get(p));
        if l == r { continue }
        let writable = safe(p) && p.split('/').all(valid_name) && !(l.is_none() && clash.contains(p));
        let target = p.split('/').fold(root.to_path_buf(), |d, s| d.join(s));
        if l == b || (l.is_none() && r != b) {
            match r {
                Some(id) => {
                    // This system can't hold the file under that name. Leave it on GitHub.
                    if !writable { skipped.insert(p.clone()); continue }
                    let file = local.get(p).map_or(target, |x| x.file.clone());
                    let data = download(api, &repo, id)?;
                    let _held = crate::hold();
                    // Written to since it was scanned? Then start over rather than lose that.
                    if fs::read(&file).ok().map(|d| blob_id(&d)).as_ref() != l { return Ok(false); }
                    write_atomic(&file, &data)?;
                    local.insert(p.clone(), Local { id: id.clone(), file });
                }
                None => {
                    let file = local[p].file.clone();
                    let _held = crate::hold();
                    if fs::read(&file).ok().map(|d| blob_id(&d)).as_ref() != l { return Ok(false); }
                    discard(&file)?;
                    local.remove(p);
                }
            }
            o.received += 1;
        } else if r == b || r.is_none() {
            if l.is_some() { up.insert(p.clone()); } else { remove.insert(p.clone()); }
        } else {
            // Both sides changed it. Ours stays; theirs goes beside it.
            let id = r.unwrap();
            let (stem, ext) = match p.rfind('.') { Some(i) if i > p.rfind('/').map_or(0, |s| s + 1) => p.split_at(i), _ => (p.as_str(), "") };
            let mut n = 1;
            let copy = loop {
                let c = if n == 1 { format!("{stem} (from GitHub){ext}") } else { format!("{stem} (from GitHub {n}){ext}") };
                match local.get(&c).map(|x| &x.id).or(there.files.get(&c)) { None => break c, Some(x) if x == id => break c, _ => n += 1 }
            };
            if !local.contains_key(&copy) {
                let file = local[p].file.with_file_name(copy.rsplit('/').next().unwrap());
                let data = download(api, &repo, id)?;
                write_atomic(&file, &data)?;
                local.insert(copy.clone(), Local { id: id.clone(), file });
            }
            if there.files.get(&copy) != Some(id) { up.insert(copy.clone()); }
            up.insert(p.clone()); o.copies.push(copy);
        }
    }
    o.skipped.extend(skipped.iter().cloned());

    if !up.is_empty() || !remove.is_empty() {
        let Some(head) = &there.head else {
            // GitHub can't build a commit in an empty repository, so the first file goes in by itself.
            let p = up.iter().next().unwrap();
            let data = fs::read(&local[p].file).map_err(text)?;
            let r = api.send("PUT", &format!("/repos/{repo}/contents/{}", encode(p)), Some(&json!({ "message": "First notes", "content": B64.encode(data) })), false)?;
            if r.status != 409 && r.status != 422 { ok(r)?; o.sent += 1; }
            return Ok(false);
        };
        let mut tree = head.clone();
        let (mut batch, mut size) = (vec![], 0);
        let flush = |batch: &mut Vec<Value>, tree: &mut String| -> Result<()> {
            if batch.is_empty() { return Ok(()); }
            let v = ok(api.send("POST", &format!("/repos/{repo}/git/trees"), Some(&json!({ "base_tree": tree, "tree": std::mem::take(batch) })), false)?)?;
            *tree = v["sha"].as_str().ok_or("GitHub gave an unexpected answer.")?.into();
            Ok(())
        };
        for p in &remove { batch.push(json!({ "path": p, "mode": "100644", "type": "blob", "sha": null })); }
        for p in &up {
            let data = fs::read(&local[p].file).map_err(text)?;
            if blob_id(&data) != local[p].id { return Ok(false); }
            size += data.len();
            // Text travels many files to a request; anything else needs its own.
            batch.push(match String::from_utf8(data) {
                Ok(s) => json!({ "path": p, "mode": "100644", "type": "blob", "content": s }),
                Err(e) => {
                    let v = ok(api.send("POST", &format!("/repos/{repo}/git/blobs"), Some(&json!({ "content": B64.encode(e.as_bytes()), "encoding": "base64" })), false)?)?;
                    if v["sha"].as_str() != Some(&local[p].id) { return Err("A file reached GitHub damaged. Try again.".into()); }
                    json!({ "path": p, "mode": "100644", "type": "blob", "sha": local[p].id })
                }
            });
            if size > 4_000_000 || batch.len() >= 400 { flush(&mut batch, &mut tree)?; size = 0; }
        }
        flush(&mut batch, &mut tree)?;
        let message = format!("Notes from {}", chrono::Local::now().format("%-d %b %Y, %H:%M"));
        let c = ok(api.send("POST", &format!("/repos/{repo}/git/commits"), Some(&json!({ "message": message, "tree": tree, "parents": [head] })), false)?)?;
        let r = api.send("PATCH", &format!("/repos/{repo}/git/refs/heads/{}", encode(&there.branch)), Some(&json!({ "sha": c["sha"], "force": false })), false)?;
        // Another device got there first.
        if r.status == 409 || r.status == 422 { return Ok(false); }
        ok(r)?;
        o.sent += up.len() + remove.len();
    }
    state.base = local.into_iter().map(|(p, l)| (p, l.id)).collect();
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::{Cell, RefCell};

    /// Enough of GitHub to sync against, with the same refusals.
    #[derive(Default)]
    struct Hub { blobs: RefCell<BTreeMap<String, Vec<u8>>>, trees: RefCell<BTreeMap<String, BTreeMap<String, String>>>, commits: RefCell<BTreeMap<String, (String, Vec<String>)>>, head: RefCell<Option<String>>, n: Cell<u32>, race: RefCell<Option<(String, String)>>, fail: RefCell<Option<&'static str>> }
    impl Hub {
        fn id(&self, k: &str) -> String { self.n.set(self.n.get() + 1); format!("{k}{}", self.n.get()) }
        fn blob(&self, d: &[u8]) -> String { let i = blob_id(d); self.blobs.borrow_mut().insert(i.clone(), d.into()); i }
        fn files(&self) -> BTreeMap<String, String> { self.head.borrow().as_ref().map(|h| self.trees.borrow()[&self.commits.borrow()[h].0].clone()).unwrap_or_default() }
        fn commit(&self, files: BTreeMap<String, String>) { let t = self.id("t"); self.trees.borrow_mut().insert(t.clone(), files); let c = self.id("c"); let p = self.head.borrow().iter().cloned().collect(); self.commits.borrow_mut().insert(c.clone(), (t, p)); *self.head.borrow_mut() = Some(c); }
        fn put(&self, p: &str, s: &str) { let mut f = self.files(); f.insert(p.into(), self.blob(s.as_bytes())); self.commit(f); }
        fn del(&self, p: &str) { let mut f = self.files(); f.remove(p); self.commit(f); }
        fn get(&self, p: &str) -> String { self.files().get(p).map_or("-".into(), |i| String::from_utf8_lossy(&self.blobs.borrow()[i]).into()) }
    }
    impl Api for Hub {
        fn send(&self, m: &str, path: &str, body: Option<&Value>, raw: bool) -> Result<Reply> {
            let r = |s: u16, v: Value| Ok(Reply { status: s, body: serde_json::to_vec(&v).unwrap() });
            let p = path.strip_prefix("/repos/me/notes").unwrap(); let b = body.cloned().unwrap_or_default();
            if self.fail.borrow().is_some_and(|f| p.contains(f)) { return Err("offline".into()); }
            match (m, p) {
                ("GET", "") => r(200, json!({ "default_branch": "main" })),
                ("GET", "/git/ref/heads/main") => match &*self.head.borrow() { Some(h) => r(200, json!({ "object": { "sha": h } })), None => r(409, json!({ "message": "Git Repository is empty." })) },
                ("GET", p) if p.starts_with("/git/trees/") => { let c = &p[11..p.find('?').unwrap()]; let t = self.commits.borrow()[c].0.clone(); r(200, json!({ "truncated": false, "tree": self.trees.borrow()[&t].iter().map(|(p, s)| json!({ "path": p, "type": "blob", "mode": "100644", "sha": s })).collect::<Vec<_>>() })) }
                ("GET", p) if p.starts_with("/git/blobs/") => { assert!(raw); Ok(Reply { status: 200, body: self.blobs.borrow()[&p[11..]].clone() }) }
                ("PUT", p) if p.starts_with("/contents/") => { let i = self.blob(&B64.decode(b["content"].as_str().unwrap()).unwrap()); self.commit([(p[10..].replace("%20", " ").replace("%C3%A9", "é"), i)].into()); r(201, json!({})) }
                ("POST", "/git/blobs") => r(201, json!({ "sha": self.blob(&B64.decode(b["content"].as_str().unwrap()).unwrap()) })),
                ("POST", "/git/trees") => {
                    if self.head.borrow().is_none() { return r(409, json!({})); }
                    let k = b["base_tree"].as_str().unwrap(); let k = self.commits.borrow().get(k).map_or(k.into(), |c| c.0.clone());
                    let mut f = self.trees.borrow()[&k].clone();
                    for e in b["tree"].as_array().unwrap() { let p = e["path"].as_str().unwrap().to_string(); if let Some(c) = e["content"].as_str() { f.insert(p, self.blob(c.as_bytes())); } else if let Some(s) = e["sha"].as_str() { f.insert(p, s.into()); } else { f.remove(&p).expect("deleting a file that isn't there"); } }
                    let t = self.id("t"); self.trees.borrow_mut().insert(t.clone(), f); r(201, json!({ "sha": t }))
                }
                ("POST", "/git/commits") => { let c = self.id("c"); self.commits.borrow_mut().insert(c.clone(), (b["tree"].as_str().unwrap().into(), vec![b["parents"][0].as_str().unwrap().into()])); r(201, json!({ "sha": c })) }
                ("PATCH", _) => {
                    assert_eq!(b["force"], json!(false));
                    let hit = self.race.borrow_mut().take(); if let Some((p, s)) = hit { self.put(&p, &s); }
                    let c = b["sha"].as_str().unwrap().to_string();
                    if self.commits.borrow()[&c].1.first() != self.head.borrow().as_ref() { return r(422, json!({ "message": "Update is not a fast forward" })); }
                    *self.head.borrow_mut() = Some(c); r(200, json!({}))
                }
                x => panic!("unexpected {x:?}"),
            }
        }
    }
    struct Dev { dir: tempfile::TempDir, st: State }
    impl Dev {
        fn new() -> Self { Dev { dir: tempfile::tempdir().unwrap(), st: State { repo: "me/notes".into(), ..Default::default() } } }
        fn w(&self, p: &str, s: &str) { let f = self.dir.path().join(p); fs::create_dir_all(f.parent().unwrap()).unwrap(); fs::write(f, s).unwrap(); }
        fn r(&self, p: &str) -> String { fs::read_to_string(self.dir.path().join(p)).unwrap_or("-".into()) }
        fn rm(&self, p: &str) { fs::remove_file(self.dir.path().join(p)).unwrap(); }
        fn sync(&mut self, h: &Hub) -> Result<Outcome> { sync(h, self.dir.path(), &mut self.st, &|p| fs::remove_file(p).map_err(text)) }
    }

    #[test] fn two_devices() {
        let h = Hub::default(); let (mut a, mut b) = (Dev::new(), Dev::new());
        a.w("Trips/é note.md", "one"); a.w("a.md", "a"); a.w(".DS_Store", "x"); a.w(".git/config", "x"); fs::write(a.dir.path().join("p.png"), [0xff, 0, 1]).unwrap();
        assert_eq!(a.sync(&h).unwrap().sent, 3); assert_eq!(h.files().len(), 3); assert_eq!(a.sync(&h).unwrap(), Outcome::default());
        b.w("mine.md", "mine"); let o = b.sync(&h).unwrap(); assert_eq!((o.received, o.sent), (3, 1));
        assert_eq!(b.r("Trips/é note.md"), "one"); assert_eq!(fs::read(b.dir.path().join("p.png")).unwrap(), [0xff, 0, 1]);
        b.rm("a.md"); b.w("Trips/é note.md", "two"); b.sync(&h).unwrap(); a.sync(&h).unwrap();
        assert_eq!((a.r("a.md"), a.r("Trips/é note.md"), a.r("mine.md")), ("-".into(), "two".into(), "mine".into()));
    }
    #[test] fn both_changed_keeps_both() {
        let h = Hub::default(); let mut a = Dev::new(); a.w("n.md", "0"); a.sync(&h).unwrap();
        h.put("n.md", "theirs"); a.w("n.md", "mine");
        *h.fail.borrow_mut() = Some("/git/commits"); assert!(a.sync(&h).is_err()); *h.fail.borrow_mut() = None; // Cut off halfway.
        let o = a.sync(&h).unwrap(); assert_eq!(o.copies, ["n (from GitHub).md"]);
        assert_eq!((a.r("n.md"), a.r("n (from GitHub).md"), h.get("n.md"), h.get("n (from GitHub).md"), h.files().len()), ("mine".into(), "theirs".into(), "mine".into(), "theirs".into(), 2));
        assert_eq!(a.sync(&h).unwrap(), Outcome::default());
    }
    #[test] fn edits_beat_deletes() {
        let h = Hub::default(); let mut a = Dev::new(); a.w("x.md", "0"); a.w("y.md", "0"); a.w("z.md", "0"); a.sync(&h).unwrap();
        h.put("x.md", "edited"); a.rm("x.md"); h.del("y.md"); a.w("y.md", "edited"); a.sync(&h).unwrap();
        assert_eq!((a.r("x.md"), h.get("y.md")), ("edited".into(), "edited".into()));
    }
    #[test] fn losing_the_folder_never_empties_github() {
        let h = Hub::default(); let mut a = Dev::new(); a.w("x.md", "0"); a.w("y.md", "1"); a.sync(&h).unwrap();
        a.rm("x.md"); a.rm("y.md"); a.sync(&h).unwrap(); assert_eq!((h.files().len(), a.r("x.md")), (2, "0".into()));
        h.del("x.md"); h.del("y.md"); a.sync(&h).unwrap(); assert_eq!((h.files().len(), a.r("x.md")), (2, "0".into()));
    }
    #[test] fn another_device_pushes_midway() {
        let h = Hub::default(); let mut a = Dev::new(); a.w("x.md", "0"); a.sync(&h).unwrap();
        a.w("x.md", "1"); *h.race.borrow_mut() = Some(("new.md".into(), "hi".into())); a.sync(&h).unwrap();
        assert_eq!((h.get("x.md"), h.get("new.md"), a.r("new.md")), ("1".into(), "hi".into(), "hi".into()));
    }
    #[test] fn names_this_system_cannot_hold_stay_on_github() {
        let h = Hub::default(); let mut a = Dev::new(); a.w("x.md", "0"); a.sync(&h).unwrap();
        for p in ["../evil.md", "a:b.md", ".github/w.yml", "X.md"] { h.put(p, "z"); }
        let o = a.sync(&h).unwrap(); assert_eq!(o.skipped, ["X.md", "a:b.md"]); assert_eq!(a.r("x.md"), "0");
        a.w("x.md", "2"); a.sync(&h).unwrap(); assert_eq!(h.files().len(), 5); assert!(!a.dir.path().parent().unwrap().join("evil.md").exists());
    }
    #[test] fn repository_names() {
        for s in ["me/notes", " https://github.com/me/notes/ ", "git@github.com:me/notes.git", "github.com/me/notes"] { assert_eq!(repo_name(s).as_deref(), Some("me/notes"), "{s}"); }
        for s in ["https://evil.com/me/notes", "me", "me/no tes", "../x", "me/..", "a/b/c"] { assert_eq!(repo_name(s), None, "{s}"); }
    }
}
