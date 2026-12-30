# Linewright

A quiet place to write, for Mac, Windows, Linux, Android and iPhone. Your notes are plain Markdown files in a folder you own.

**[See it and download it](https://theamolghuge.github.io/linewright/)**

![Linewright with a travel note open](site/shots/preview.webp)

## What it does

- **Type `/`** for headings, checklists, tables, dates and more, or select words for a small formatting bar.
- **Write and Preview.** One button lays the note out and takes you back. Checkboxes work in Preview.
- **Links between notes** with `[[`, and a list of the notes that point to the one you're in.
- **Search** every note as you type.
- **Folders, tabs and a Home screen** with pinned and recent notes.
- **Pictures, sound and video**, including YouTube and Vimeo.
- **A writing timer** and **Forward only**, which turns off delete and undo.
- **Sync** through a GitHub repository of your own. If a note changes in two places, both versions are kept.

The Android and iPhone versions are early, and haven't been tried on real phones yet.

## In this repository

| Folder | What it is |
| --- | --- |
| [`app`](app) | The app: a Rust core and one shared screen, built with [Tauri](https://tauri.app). Its README has the details, and how to build it. |
| [`site`](site) | The website. |
| [`.github/workflows`](.github/workflows) | Builds all five versions and publishes the website after each change. |

Something not working? [Open an issue](https://github.com/theamolghuge/linewright/issues) and say which device you're using.

## Licence

[MIT](LICENSE). The icons are Google's Material Symbols, under [Apache 2.0](app/ui/icons-LICENSE.txt), and the website's typeface is Recursive, under the [SIL Open Font License](site/recursive-LICENSE.txt).
