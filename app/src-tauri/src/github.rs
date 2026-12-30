//! Talks to api.github.com.
use linewright_core::{sync::{Api, Reply}, Result};
use serde_json::Value;
use std::{path::Path, time::Duration};

/// Kept out of the page and out of the notes folder.
pub struct Token(String);
impl Token {
    pub fn new(t: &str) -> Self { Token(t.into()) }

    pub fn find(data: &Path) -> Option<Token> { Self::saved(data).or_else(Self::from_gh) }

    #[cfg(any(target_os = "macos", target_os = "ios", target_os = "windows"))]
    fn entry() -> Option<keyring::Entry> { if std::env::var_os("LINEWRIGHT_HOME").is_some() { return None; } keyring::Entry::new("app.linewright.notes", "github").ok() }
    #[cfg(any(target_os = "macos", target_os = "ios", target_os = "windows"))]
    fn saved(_: &Path) -> Option<Token> { Self::entry()?.get_password().ok().map(Token) }
    #[cfg(any(target_os = "macos", target_os = "ios", target_os = "windows"))]
    pub fn save(&self, _: &Path) -> Result<()> { Self::entry().ok_or("No password store")?.set_password(&self.0).map_err(|e| format!("Couldn’t save the token: {e}")) }

    // Android: the app's private storage, which other apps can't read. Linux: a file only this user can read, since not every desktop has a password store.
    #[cfg(not(any(target_os = "macos", target_os = "ios", target_os = "windows")))]
    fn saved(data: &Path) -> Option<Token> { std::fs::read_to_string(data.join("token")).ok().map(Token) }
    #[cfg(not(any(target_os = "macos", target_os = "ios", target_os = "windows")))]
    pub fn save(&self, data: &Path) -> Result<()> {
        use std::{io::Write, os::unix::fs::OpenOptionsExt};
        std::fs::create_dir_all(data).map_err(|e| e.to_string())?;
        std::fs::OpenOptions::new().write(true).create(true).truncate(true).mode(0o600).open(data.join("token")).and_then(|mut f| f.write_all(self.0.as_bytes())).map_err(|e| e.to_string())
    }

    /// The sign-in of GitHub's own command-line tool, if it is there.
    #[cfg(desktop)]
    fn from_gh() -> Option<Token> {
        if std::env::var_os("LINEWRIGHT_HOME").is_some() { return None; }
        ["/opt/homebrew/bin/gh", "/usr/local/bin/gh", "gh"].iter().find_map(|gh| {
            let mut c = std::process::Command::new(gh);
            c.args(["auth", "token", "--hostname", "github.com"]);
            #[cfg(windows)]
            { use std::os::windows::process::CommandExt; c.creation_flags(0x0800_0000); } // No flash of a console window.
            let o = c.output().ok()?;
            let t = String::from_utf8(o.stdout).ok()?.trim().to_string();
            (o.status.success() && !t.is_empty()).then_some(Token(t))
        })
    }
    #[cfg(mobile)]
    fn from_gh() -> Option<Token> { None }
}

pub struct GitHub { agent: ureq::Agent, token: Token }
impl GitHub {
    pub fn new(token: Token) -> Self {
        let tls = ureq::tls::TlsConfig::builder();
        #[cfg(not(any(target_os = "android", target_os = "linux")))]
        let tls = tls.provider(ureq::tls::TlsProvider::NativeTls);
        let c = ureq::Agent::config_builder().http_status_as_error(false).https_only(true).tls_config(tls.build())
            .timeout_connect(Some(Duration::from_secs(20))).timeout_recv_response(Some(Duration::from_secs(90))).timeout_global(Some(Duration::from_secs(600))).build();
        GitHub { agent: c.into(), token }
    }
    pub fn signed_in(data: &Path) -> Result<Self> { Token::find(data).map(Self::new).ok_or("Sign in to GitHub first.".into()) }
    pub fn check(&self) -> Result<()> {
        match self.send("GET", "/user", None, false)?.status { 200 => Ok(()), 401 => Err("GitHub didn’t accept that token.".into()), s => Err(format!("GitHub answered with an error ({s}).")) }
    }
}
impl Api for GitHub {
    fn send(&self, method: &str, path: &str, body: Option<&Value>, raw: bool) -> Result<Reply> {
        let r = ureq::http::Request::builder().method(method).uri(format!("https://api.github.com{path}"))
            .header("Authorization", format!("Bearer {}", self.token.0)).header("User-Agent", "Linewright").header("X-GitHub-Api-Version", "2022-11-28")
            .header("Accept", if raw { "application/vnd.github.raw+json" } else { "application/vnd.github+json" });
        let offline = |_| "GitHub couldn’t be reached. Check your internet connection. Your notes are safe on this device.".to_string();
        let mut res = match body {
            Some(b) => self.agent.run(r.header("Content-Type", "application/json").body(serde_json::to_vec(b).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?).map_err(offline)?,
            None => self.agent.run(r.body(()).map_err(|e| e.to_string())?).map_err(offline)?,
        };
        Ok(Reply { status: res.status().as_u16(), body: res.body_mut().with_config().limit(200_000_000).read_to_vec().map_err(offline)? })
    }
}

#[cfg(test)]
mod tests {
    /// Needs the internet: cargo test -p linewright -- --ignored
    #[test]
    #[ignore]
    fn reaches_github() { assert_eq!(super::GitHub::new(super::Token::new("not-a-token")).check().unwrap_err(), "GitHub didn’t accept that token."); }
}
