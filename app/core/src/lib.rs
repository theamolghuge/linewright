//! Everything about notes that doesn't depend on the screen: files, folders and GitHub sync.
pub mod library;
pub mod sync;

pub type Result<T> = std::result::Result<T, String>;

/// The name git gives to a file's contents.
pub fn blob_id(data: &[u8]) -> String {
    use sha1::{Digest, Sha1};
    let mut h = Sha1::new();
    h.update(format!("blob {}\0", data.len()));
    h.update(data);
    h.finalize().iter().map(|b| format!("{b:02x}")).collect()
}

/// Held while checking that a file is unchanged and then writing it, so saving and syncing can't slip between each other's two steps.
pub(crate) static FILES: std::sync::Mutex<()> = std::sync::Mutex::new(());
pub(crate) fn hold() -> std::sync::MutexGuard<'static, ()> { FILES.lock().unwrap_or_else(|e| e.into_inner()) }

/// Replaces a file in one step, so a crash can't leave half of it.
pub(crate) fn write_atomic(path: &std::path::Path, data: &[u8]) -> Result<()> {
    use std::{fs, io::Write};
    let dir = path.parent().ok_or("No folder")?;
    fs::create_dir_all(dir).map_err(text)?;
    // A dot name keeps it out of the file list and out of sync.
    let tmp = dir.join(format!(".lw-{}-{}.tmp", std::process::id(), blob_id(path.to_string_lossy().as_bytes())));
    let done = (|| {
        let mut f = fs::File::create(&tmp)?;
        f.write_all(data)?;
        f.sync_all()?;
        if let Ok(m) = fs::metadata(path) { let _ = fs::set_permissions(&tmp, m.permissions()); }
        fs::rename(&tmp, path)
    })();
    if done.is_err() { let _ = fs::remove_file(&tmp); }
    done.map_err(text)
}
pub(crate) fn text(e: impl std::fmt::Display) -> String { e.to_string() }
