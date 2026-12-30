//! The writing folder: notes in ordinary folders. Paths are relative to it and use `/` on every system.
use crate::{blob_id, text, write_atomic, Result};
use serde::Serialize;
use std::{collections::HashMap, fs, path::PathBuf, sync::Mutex, time::SystemTime};

pub const ATTACHMENTS: &str = "Attachments";
/// Returned by `write` when another program changed the file.
pub const CHANGED: &str = "CHANGED";
const NOTES: [&str; 4] = ["md", "markdown", "mdown", "txt"];

#[derive(Serialize, Debug, PartialEq)]
pub struct Item { pub path: String, pub title: String, pub time: u64, pub children: Option<Vec<Item>> }

#[derive(Serialize, Debug)]
pub struct Note { pub text: String, pub crlf: bool, pub seen: String }

fn millis(t: SystemTime) -> u64 { t.duration_since(SystemTime::UNIX_EPOCH).map_or(0, |d| d.as_millis() as u64) }

/// A note as search sees it. `time` is when it last changed, in milliseconds.
#[derive(Serialize, Debug)]
pub struct Text { pub path: String, pub text: String, pub time: u64 }

pub struct Library { pub root: PathBuf, titles: Mutex<HashMap<String, (SystemTime, String)>> }

fn stem_ext(name: &str) -> (&str, &str) { match name.rfind('.') { Some(i) if i > 0 => name.split_at(i), _ => (name, "") } }
fn join(dir: &str, name: &str) -> String { if dir.is_empty() { name.into() } else { format!("{dir}/{name}") } }
fn parent(path: &str) -> &str { path.rfind('/').map_or("", |i| &path[..i]) }
fn name_of(path: &str) -> &str { path.rsplit('/').next().unwrap_or(path) }
pub fn is_note(path: &str) -> bool { let e = stem_ext(name_of(path)).1.to_lowercase(); NOTES.iter().any(|n| e == format!(".{n}")) }

/// A name every system can store. Windows is the strictest.
pub fn valid_name(n: &str) -> bool {
    let base = n.split('.').next().unwrap_or("").to_uppercase();
    let reserved = ["CON", "PRN", "AUX", "NUL"].contains(&base.as_str()) || (base.len() == 4 && (base.starts_with("COM") || base.starts_with("LPT")) && base.as_bytes()[3].is_ascii_digit());
    !n.is_empty() && !n.starts_with('.') && !n.ends_with(['.', ' ']) && !reserved && n.len() < 200 && !n.chars().any(|c| c.is_control() || r#"<>:"/\|?*"#.contains(c))
}
/// Refuses anything that could reach outside the writing folder.
pub fn safe(path: &str) -> bool {
    !path.contains(['\\', '\0']) && path.split('/').all(|p| !p.is_empty() && !p.starts_with('.') && !(cfg!(windows) && !valid_name(p)))
}

/// True for a file named only by date and time, which goes by its first line instead.
pub fn is_dated(path: &str) -> bool {
    let s = stem_ext(name_of(path)).0;
    s.get(..19).is_some_and(|d| chrono::NaiveDateTime::parse_from_str(d, "%Y-%m-%d %H.%M.%S").is_ok()) && s[19..].chars().all(|c| c == ' ' || c.is_ascii_digit())
}

pub fn title(s: &str) -> Option<String> {
    let mut media = false;
    for line in s.lines() {
        let mut l = line.to_string();
        // Skip pictures: ![...](...)
        while let Some(a) = l.find("![") {
            let Some(b) = l[a..].find("](").map(|i| a + i) else { break };
            let Some(c) = l[b..].find(')').map(|i| b + i) else { break };
            l.replace_range(a..=c, ""); media = true;
        }
        let t = l.trim_matches(|c: char| "#*>- \t\u{feff}".contains(c));
        if !t.is_empty() { return Some(t.chars().take(80).collect()); }
    }
    media.then(|| "Picture or video".into())
}

fn decode(data: &[u8]) -> String {
    if let Some((e, n)) = encoding_rs::Encoding::for_bom(data) { return e.decode_without_bom_handling(&data[n..]).0.into_owned(); }
    match std::str::from_utf8(data) { Ok(s) => s.into(), Err(_) => encoding_rs::WINDOWS_1252.decode_without_bom_handling(data).0.into_owned() }
}

impl Library {
    pub fn new(root: PathBuf) -> Self { Library { root, titles: Default::default() } }

    pub fn full(&self, path: &str) -> Result<PathBuf> {
        if path.is_empty() { return Ok(self.root.clone()); }
        if !safe(path) { return Err(format!("“{path}” isn’t a usable path.")); }
        Ok(path.split('/').fold(self.root.clone(), |p, s| p.join(s)))
    }
    fn exists(&self, path: &str) -> bool { self.full(path).is_ok_and(|p| p.exists()) }

    /// The name itself, or the name with a number when something already has it.
    fn free(&self, dir: &str, name: &str, taken: &[String]) -> String {
        let (stem, ext) = stem_ext(name);
        let mut p = join(dir, name);
        let mut n = 2;
        while self.exists(&p) || taken.contains(&p) { p = join(dir, &format!("{stem} {n}{ext}")); n += 1; }
        p
    }

    /// Reserves a name only; the file appears on first save, so blank entries leave nothing behind.
    pub fn new_entry(&self, dir: &str, taken: &[String]) -> Result<String> {
        self.full(dir)?;
        Ok(self.free(dir, &chrono::Local::now().format("%Y-%m-%d %H.%M.%S.md").to_string(), taken))
    }

    /// Folders first, then dated notes with the newest on top, then named notes.
    pub fn tree(&self) -> Vec<Item> {
        let mut old = self.titles.lock().unwrap();
        let mut seen = HashMap::new();
        let out = self.list("", &old, &mut seen);
        *old = seen;
        out
    }
    fn list(&self, dir: &str, old: &HashMap<String, (SystemTime, String)>, seen: &mut HashMap<String, (SystemTime, String)>) -> Vec<Item> {
        let (mut folders, mut dated, mut named) = (vec![], vec![], vec![]);
        let Ok(rd) = self.full(dir).and_then(|p| fs::read_dir(p).map_err(text)) else { return vec![] };
        for e in rd.flatten() {
            let Ok(name) = e.file_name().into_string() else { continue };
            let (path, Ok(kind)) = (join(dir, &name), e.file_type()) else { continue };
            if !safe(&path) { continue }
            if kind.is_dir() {
                if path != ATTACHMENTS { folders.push(Item { time: 0, children: Some(self.list(&path, old, seen)), title: name, path }); }
            } else if is_note(&path) {
                let at = e.metadata().and_then(|m| m.modified()).unwrap_or(SystemTime::UNIX_EPOCH);
                let time = millis(at);
                if !is_dated(&path) { named.push(Item { time, title: stem_ext(&name).0.into(), path, children: None }); continue }
                let title = match old.get(&path) {
                    Some((t, s)) if *t == at => s.clone(),
                    _ => fs::read(e.path()).ok().and_then(|d| title(&decode(&d))).unwrap_or("Blank".into()),
                };
                seen.insert(path.clone(), (at, title.clone()));
                dated.push(Item { path, title, time, children: None });
            }
        }
        folders.sort_by_key(|i| i.title.to_lowercase()); named.sort_by_key(|i| i.title.to_lowercase());
        dated.sort_by(|a, b| b.path.cmp(&a.path));
        folders.into_iter().chain(dated).chain(named).collect()
    }

    /// Every note, for searching. Ones that can't be read are left out.
    pub fn texts(&self) -> Vec<Text> {
        fn walk(l: &Library, dir: &str, out: &mut Vec<Text>) {
            let Ok(rd) = l.full(dir).and_then(|p| fs::read_dir(p).map_err(text)) else { return };
            for e in rd.flatten() {
                let Ok(name) = e.file_name().into_string() else { continue };
                let (path, Ok(kind)) = (join(dir, &name), e.file_type()) else { continue };
                if !safe(&path) { continue }
                if kind.is_dir() { if path != ATTACHMENTS { walk(l, &path, out) } continue }
                if !is_note(&path) { continue }
                let Ok(n) = l.read(&path) else { continue };
                let time = e.metadata().and_then(|m| m.modified()).map_or(0, millis);
                out.push(Text { path, text: n.text, time });
            }
        }
        let mut out = vec![]; walk(self, "", &mut out); out
    }

    pub fn read(&self, path: &str) -> Result<Note> {
        let data = fs::read(self.full(path)?).map_err(text)?;
        let t = decode(&data);
        Ok(Note { crlf: t.contains("\r\n"), text: t.replace("\r\n", "\n").replace('\r', "\n"), seen: blob_id(&data) })
    }
    /// What `seen` would be now; empty when there is no file.
    pub fn stamp(&self, path: &str) -> Result<String> { Ok(fs::read(self.full(path)?).map(|d| blob_id(&d)).unwrap_or_default()) }

    /// `seen` is what this app last read or wrote. If the file no longer matches, nothing is written.
    pub fn write(&self, path: &str, content: &str, crlf: bool, seen: &str, force: bool) -> Result<String> {
        if !is_note(path) { return Err("Notes must be text files.".into()); }
        let _held = crate::hold();
        let now = self.stamp(path)?;
        // A file deleted elsewhere is simply written again.
        if !force && !now.is_empty() && now != seen { return Err(CHANGED.into()); }
        let data = if crlf { content.replace('\n', "\r\n") } else { content.to_string() };
        write_atomic(&self.full(path)?, data.as_bytes())?;
        Ok(blob_id(data.as_bytes()))
    }

    pub fn new_folder(&self, dir: &str, name: &str) -> Result<String> {
        let p = join(dir, check(name)?);
        if self.exists(&p) { return Err(format!("“{}” already exists here.", name.trim())); }
        fs::create_dir_all(self.full(&p)?).map_err(text)?;
        Ok(p)
    }
    pub fn rename(&self, path: &str, name: &str) -> Result<String> {
        let from = self.full(path)?;
        let mut n = check(name)?.to_string();
        if from.is_file() && !is_note(&n) { n += stem_ext(name_of(path)).1; }
        let to = join(parent(path), &n);
        if to == path { return Ok(to); }
        // Changing only capitals finds the same file, which is fine.
        if to.to_lowercase() != path.to_lowercase() && self.exists(&to) { return Err(format!("“{n}” already exists here.")); }
        fs::rename(from, self.full(&to)?).map_err(text)?;
        Ok(to)
    }
    pub fn move_to(&self, path: &str, dir: &str) -> Result<String> {
        if parent(path) == dir { return Ok(path.into()); }
        if dir == path || dir.starts_with(&format!("{path}/")) { return Err("A folder can’t go inside itself.".into()); }
        let to = self.free(dir, name_of(path), &[]);
        fs::create_dir_all(self.full(dir)?).map_err(text)?;
        fs::rename(self.full(path)?, self.full(&to)?).map_err(text)?;
        Ok(to)
    }
    /// For systems with no Trash of their own: a hidden folder that never syncs.
    pub fn hide(&self, path: &str) -> Result<()> {
        let bin = self.root.join(".trash");
        fs::create_dir_all(&bin).map_err(text)?;
        let to = bin.join(format!("{} {}", chrono::Local::now().format("%Y%m%d%H%M%S%3f"), name_of(path)));
        fs::rename(self.full(path)?, to).map_err(text)
    }

    /// Stores a picture or media file and returns its link. Links start at the top folder, as GitHub reads them, so they survive moving a note.
    pub fn attach(&self, name: &str, data: &[u8]) -> Result<String> {
        let (stem, ext) = stem_ext(name);
        let clean: String = stem.chars().map(|c| if c.is_control() || r#"<>:"/\|?*#%"#.contains(c) { '-' } else { c }).collect();
        let clean = clean.trim_matches(|c| c == '.' || c == ' ').chars().take(80).collect::<String>();
        let stamp = chrono::Local::now().format("%Y-%m-%d-%H.%M.%S").to_string();
        let mut n = format!("{}{}", if clean.is_empty() { stamp.as_str() } else { &clean }, ext.to_lowercase());
        if !valid_name(&n) { n = format!("{stamp}.bin"); }
        let p = self.free(ATTACHMENTS, &n, &[]);
        write_atomic(&self.full(&p)?, data)?;
        Ok("/".to_string() + &p.bytes().map(|b| if b.is_ascii_alphanumeric() || b"/-._~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect::<String>())
    }
}
fn check(name: &str) -> Result<&str> {
    let n = name.trim();
    if valid_name(n) { Ok(n) } else { Err("Names can’t be empty, start with a dot, or contain < > : \" / \\ | ? *".into()) }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn lib() -> (tempfile::TempDir, Library) { let d = tempfile::tempdir().unwrap(); let l = Library::new(d.path().join("Notes")); (d, l) }
    fn show(i: &[Item]) -> String { i.iter().map(|i| i.title.clone() + &i.children.as_ref().map_or(String::new(), |c| format!("({})", show(c)))).collect::<Vec<_>>().join(",") }

    #[test] fn folders_and_notes() {
        let (_d, l) = lib();
        assert!(l.tree().is_empty());
        let e = l.new_entry("", &[]).unwrap();
        assert!(is_dated(&e) && l.new_entry("", &[e.clone()]).unwrap() != e && !l.root.exists());
        l.write(&e, "\n![](x.png)\n# Morning\nx", false, "", false).unwrap();
        l.new_folder("", "Trips").unwrap(); let goa = l.new_folder("Trips", "Goa").unwrap();
        l.write("Trips/Ideas.md", "beach", false, "", false).unwrap(); l.write("Ideas.md", "other", false, "", false).unwrap();
        l.attach("p.png", b"1").unwrap();
        let mut t: Vec<_> = l.texts().into_iter().map(|t| t.text).collect(); t.sort(); assert_eq!(t, ["\n![](x.png)\n# Morning\nx", "beach", "other"]);
        assert_eq!(show(&l.tree()), "Trips(Goa(),Ideas),Morning,Ideas");
        assert!(l.move_to("Trips", "Trips/Goa").is_err() && l.move_to("Trips", "Trips").is_err());
        assert_eq!(l.move_to("Ideas.md", "Trips").unwrap(), "Trips/Ideas 2.md");
        assert_eq!(l.read("Trips/Ideas.md").unwrap().text, "beach");
        assert!(l.rename("Trips/Ideas 2.md", "Ideas").is_err());
        assert_eq!(l.rename("Trips/Ideas 2.md", "ideas b").unwrap(), "Trips/ideas b.md");
        assert_eq!(l.rename("Trips/ideas b.md", "Ideas B").unwrap(), "Trips/Ideas B.md");
        l.move_to(&e, &goa).unwrap();
        l.hide("Trips").unwrap(); assert!(l.tree().is_empty());
    }
    #[test] fn names() {
        for n in ["", " ", ".x", "a/b", "a:b", "a\\b", "con", "NUL.txt", "x.", "com1"] { assert!(check(n).is_err(), "{n}"); }
        for n in ["é note", "Plan (v2)", "console", "日本"] { assert!(check(n).is_ok(), "{n}"); }
        let (_d, l) = lib();
        for p in ["../x.md", "/etc/x.md", "a/../../x.md", ".git/x.md", "a\\..\\x.md", "a//b.md"] { assert!(l.read(p).is_err_and(|e| e.contains("usable")), "{p}"); assert!(l.write(p, "", false, "", true).is_err()); }
        assert!(l.write("x.sh", "", false, "", false).is_err());
        assert!(!is_dated("2026-12-30 10.00.00 Goa.md") && !is_dated("notes.md") && is_dated("a/2026-12-30 10.00.00 2.md"));
        assert_eq!(title("![](a.png)").as_deref(), Some("Picture or video")); assert_eq!(title(" \n"), None);
    }
    #[test] fn saving_never_overwrites_someone_else() {
        let (_d, l) = lib();
        let s = l.write("a.md", "one\ntwo", true, "", false).unwrap();
        assert_eq!(fs::read(l.root.join("a.md")).unwrap(), b"one\r\ntwo");
        let n = l.read("a.md").unwrap(); assert!(n.crlf && n.text == "one\ntwo" && n.seen == s);
        fs::write(l.root.join("a.md"), "theirs").unwrap();
        assert_eq!(l.write("a.md", "mine", false, &s, false).unwrap_err(), CHANGED);
        assert_eq!(l.read("a.md").unwrap().text, "theirs");
        l.write("a.md", "mine", false, &s, true).unwrap(); fs::remove_file(l.root.join("a.md")).unwrap();
        l.write("a.md", "again", false, "gone", false).unwrap();
        fs::write(l.root.join("w.txt"), b"caf\xe9").unwrap(); assert_eq!(l.read("w.txt").unwrap().text, "café");
        assert_eq!(fs::read_dir(&l.root).unwrap().count(), 2, "no leftovers");
    }
    #[test] fn attachments() {
        let (_d, l) = lib();
        assert_eq!(l.attach("my pic (1).PNG", b"1").unwrap(), "/Attachments/my%20pic%20%281%29.png");
        assert_eq!(l.attach("../../evil.png", b"1").unwrap(), "/Attachments/-..-evil.png");
        assert!(l.attach(".png", b"1").unwrap().starts_with("/Attachments/"));
        assert_ne!(l.attach("a.png", b"1").unwrap(), l.attach("a.png", b"2").unwrap());
    }
}
