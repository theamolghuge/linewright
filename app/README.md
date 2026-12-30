# Linewright for Mac, Windows, Linux, Android and iPhone

A Rust core with one shared screen, built with [Tauri](https://tauri.app).

| Folder | What it is |
| --- | --- |
| `core` | Notes, folders and GitHub sync. No screen, fully tested. |
| `src-tauri` | Connects the core to each system. |
| `ui` | What you see: the editor, tabs, files and buttons. Icons are Google’s Material Symbols (Apache 2.0). |

Notes are ordinary Markdown files in `Documents/Linewright` on Mac, Windows and Linux. On phones they live inside the app, and GitHub sync carries them between devices.

## Finding your way around

The sidebar on the left has **New entry**, **Search**, **Home**, your folders and **Settings**. The menu button folds it to icons (**⌃⌘S** on Mac, **Ctrl+\** on Windows); on phones and in narrow windows the same button opens it as a drawer. On a Mac the tabs sit in the title bar. At the top right are the saved or synced state, **Preview** (which becomes **Write**, to go back) and **More** (⋮). The bottom bar has the word count, and the timer once you start it from **More** or with `/timer`.

## Finding and linking notes

Press **⌘K** (**Ctrl+K** on Windows) or **Search** in the sidebar to search notes, folders and actions as you type. Choose a note to open it at the match. Link notes with `[[Note title]]`; hold **⌘** on Mac or **Ctrl** on Windows/Linux and click the link to open it. Typing `[[` lists your notes to choose from. You can use `[[Note title|display text]]` when the link should read differently. The note menu and **More** menu include **Show Backlinks** for notes that link to the current note.

## Home

Linewright opens on **Home**: pinned notes, then recent ones. Pin a note from its card or its menu. **⌘⇧H** or **Home** in the sidebar goes back there. **Settings → Writing** can open where you left off instead. Pins are kept on each device.

## Commands

Select some text for a small bar with bold, italic, link and headings. **⌘B** and **⌘I** work too.

Type `/` while writing for a menu of commands: `/h1` to `/h4`, `/bullet`, `/todo`, `/table`, `/date`, `/note` and more. Keep typing to narrow it, then press Enter. `/h1` and the other headings also work with a space. **Settings → Writing** lists them all.

## Settings

**Settings** at the bottom of the sidebar, or **⌘,** (**Ctrl+,** on Windows), has the theme, typeface, text size, Forward only, timer, GitHub sync and shortcuts.

## Sync

Connect a GitHub repository in **Settings → GitHub sync**. **Sync automatically** is off until you turn it on, for each device: it then syncs about 30 seconds after you stop writing, when the app opens, and every five minutes while it's open. The cloud in the bottom bar says how it's going. If a note changes in two places, both versions are kept.

## Preview

**Preview** at the top right, or **⌘⇧P** on Mac (**Ctrl+Shift+P** on Windows), shows the entry laid out: headings, lists, tasks, tables, code, pictures and players. Click a task to tick it. Click a link or a `[[note link]]` to follow it. **Write**, or the same keys, takes you back to the same place. Your choice stays on for every note, and after a restart, until you change it. A new entry always starts in Write. On a phone it's in **More**. HTML inside a note is shown as text and never run.

## Download

Every push to `main` that changes the app builds it for all five systems on GitHub, and puts the result in **Releases → Latest build**. It takes about 15 minutes. If one of them fails, the last good build stays up.

| For | File | Good to know |
| --- | --- | --- |
| Mac | `Linewright-Mac.dmg` | Apple chips and Intel. Not notarised, so the first time allow it in **System Settings → Privacy & Security**. |
| Windows | `Linewright-Windows.exe` | Not signed, so choose **More info → Run anyway**. |
| Linux | `Linewright-Linux.AppImage`, `.deb`, `.rpm` | 64-bit Intel and AMD, Ubuntu 22.04 or as recent. Make the AppImage executable, then open it. |
| Android | `Linewright-Android.apk` | Installs over the last one and keeps your notes. |
| iPhone | `Linewright-iPhone-unsigned.ipa` | Needs Sideloadly or AltStore and your Apple ID. With a free one it has to be renewed every 7 days. |

For a version that stays, change `version` in `src-tauri/tauri.conf.json`, commit, then `git tag v0.3.0 && git push origin v0.3.0`. To build just one system, use **Actions → Build apps → Run workflow**.

The `ANDROID_KEYSTORE` secret is the signing key, `~/.android/debug.keystore` in base64. Keep a copy of that file: phones only accept updates signed with it.

## Build it yourself

You need [Rust](https://rustup.rs) and Node. Then, in this folder:

```sh
npm install
npx tauri build            # Mac, Windows or Linux, for the system you are on
./scripts/android.sh       # Android; the script says what it needs
./scripts/iphone.sh        # iPhone, unsigned; needs a Mac with Xcode
node scripts/icons.mjs     # redraws the app icon in every size, for every system
./scripts/selftest.sh      # drives the real app in a scratch folder
npm test && cargo test -p linewright-core
```

What Linux needs first is in the **System libraries** step of `.github/workflows/apps.yml`.
