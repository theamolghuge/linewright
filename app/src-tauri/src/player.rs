//! YouTube only plays for pages with a web address, and on Apple systems and Linux this app's page hasn't one.
//! This serves one fixed page to this device alone; it holds nothing but the video frame.
use std::{io::{Read, Write}, net::TcpListener, sync::OnceLock, time::Duration};

pub fn start() -> Option<String> {
    static AT: OnceLock<Option<String>> = OnceLock::new();
    AT.get_or_init(|| {
        let l = TcpListener::bind("127.0.0.1:0").ok()?;
        let port = l.local_addr().ok()?.port();
        std::thread::spawn(move || for mut s in l.incoming().flatten() {
            let _ = s.set_read_timeout(Some(Duration::from_secs(2)));
            let mut b = [0; 2048];
            let n = s.read(&mut b).unwrap_or(0);
            let line = String::from_utf8_lossy(&b[..n]);
            let q = line.strip_prefix("GET /youtube/").and_then(|r| r.split(' ').next()).unwrap_or("");
            let (id, start) = q.split_once('/').unwrap_or((q, "0"));
            let good = id.len() == 11 && id.bytes().all(|c| c.is_ascii_alphanumeric() || b"-_".contains(&c)) && start.len() < 8 && start.bytes().all(|c| c.is_ascii_digit());
            let page = if good { format!(r#"<!doctype html><meta name="referrer" content="strict-origin-when-cross-origin"><style>html,body,iframe{{margin:0;width:100%;height:100%;border:0;background:#000;overflow:hidden}}</style><iframe src="https://www.youtube-nocookie.com/embed/{id}?autoplay=1&playsinline=1&start={start}" allow="autoplay; encrypted-media; fullscreen; picture-in-picture" allowfullscreen></iframe>"#) } else { String::new() };
            let _ = write!(s, "HTTP/1.1 {}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{page}", if good { "200 OK" } else { "404 Not Found" }, page.len());
        });
        Some(format!("http://127.0.0.1:{port}/youtube/"))
    }).clone()
}
