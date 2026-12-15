<div align="center">
  <img src="docs/social/beiyemd-cover.png" width="100%" alt="BeiyeMD · 北页">
  <p><strong>Open Markdown. Start writing.</strong></p>
  <p>Edit local files on Windows and macOS. No account or import required.</p>
  <p>
    <a href="#download"><strong>Download v2.0.0</strong></a> ·
    <a href="#user-guide">User guide</a> ·
    <a href="#run-from-source">Run from source</a> ·
    <a href="https://chenzhiyong1994.github.io/BeiyeMD/?lang=en">Website</a> ·
    <a href="README_CN.md">简体中文</a>
  </p>
</div>

## Download

| Platform | Hardware | Installer |
| --- | --- | --- |
| Windows 10+ (x64) | 64-bit Intel or AMD PC | [BeiyeMD-Setup-2.0.0-Windows-x64.exe](https://github.com/chenzhiyong1994/BeiyeMD/releases/download/v2.0.0/BeiyeMD-Setup-2.0.0-Windows-x64.exe) |
| macOS 13+ (arm64) | Apple silicon Mac (M series) | [BeiyeMD-2.0.0-mac-arm64.dmg](https://github.com/chenzhiyong1994/BeiyeMD/releases/download/v2.0.0/BeiyeMD-2.0.0-mac-arm64.dmg) |
| macOS 13+ (x64) | Intel Mac | [BeiyeMD-2.0.0-mac-x64.dmg](https://github.com/chenzhiyong1994/BeiyeMD/releases/download/v2.0.0/BeiyeMD-2.0.0-mac-x64.dmg) |

[v2.0.0 release notes](https://github.com/chenzhiyong1994/BeiyeMD/releases/tag/v2.0.0) · [Download SHA256SUMS.txt](https://github.com/chenzhiyong1994/BeiyeMD/releases/download/v2.0.0/SHA256SUMS.txt)

The Windows installer has no commercial code signature. The macOS app is **not notarized by Apple**. Your system may warn you or block the first launch. Check the download source and SHA-256 checksum before installing. See the [macOS installation guide](docs/macos-installation.md#english) for details.

## User guide

Open a `.md` file and edit the text directly in **Preview**. Switch to **Source** to check an image path, fix a link or edit the full Markdown. The interface is available in Simplified Chinese, Traditional Chinese and English.

![The BeiyeMD workspace with multiple documents open](docs/screenshots/beiyemd-workspace.png)

### Write with a reference open

1. **Gather your files.** Use the sidebar to create or open documents in the same window. Choose **••• Document actions → Open folder…** in the upper right to browse local folders. To work in a separate window, choose **File → New Window** or **File → Open in New Window…**.
2. **Find a passage.** Press `Ctrl + P` (`Cmd + P` on Mac) to search file names and the contents of documents open in this window. In Preview, hold `Ctrl` or `Cmd` and click a relative Markdown link to follow it. Links to headings in the same document take a single click.
3. **Compare documents.** Choose **••• Document actions → Compare documents**. Pick a read-only reference on the right and switch it between Preview and Source independently. Click **Swap documents** to edit the reference. Narrow windows stack the two panes vertically.

Each open document keeps its draft, cursor and scroll position. Pin frequently used files in the sidebar or drag them within a group to reorder them. To resume reading after reopening a file, enable **File → Remember Reading Positions**. This setting is off by default. Turning it off clears saved positions on this device.

### Work on a long draft

- **Navigate by heading.** The outline follows your reading position. Collapse sections or jump to a heading. For long files, Source renders only the lines near the visible area. Searches and replacements still cover the whole document. Very large files open in Source first.
- **Add content.** Type `/` in an empty paragraph in Preview to insert a heading, task, table, image, code block or formula. Select text to format it or add a link.
- **Set up the page.** Open **Aa Reading settings** to choose from six themes, adjust the font, size, spacing and line width, or turn on read-only mode or typewriter scrolling. Press `Esc` to leave focus mode.

### When a file changes elsewhere

| What happened | What BeiyeMD does |
| --- | --- |
| You have no unsaved edits | Reloads the file automatically. Click **External changes synced** to review each change. |
| You have unsaved edits | Keeps your draft. Click **Changed on disk** to compare the two versions line by line. BeiyeMD checks the file again before saving. If there's a conflict, save a copy, confirm the overwrite or cancel. |
| The file was moved or deleted | Offers to save a copy or recreate the file at its original path. |

**File → Keep Local Drafts for Crash Recovery** is on by default. BeiyeMD periodically saves the latest draft of each edited document in `recovery/` in the local app data directory. After a crash, you can reopen these drafts as unsaved copies on the next launch. The original files stay untouched. Saving, discarding changes or disabling recovery clears the corresponding drafts. Save regularly, as recovery may miss your last few edits.

### Share a document

Open **••• Document actions** to export a PDF, HTML file or tall PNG, or to copy rich text. To share the source, choose **Bundle with images**. BeiyeMD copies the Markdown and local images into a new folder and updates the image paths in the copy. Remote images still use their original URLs.

## Keyboard shortcuts

On macOS, use `Cmd` for `Ctrl` and `Option` for `Alt`.

| Action | Shortcut |
| --- | --- |
| Create / open in a new window | `Ctrl + N` / `Ctrl + O` |
| Quick Open / toggle sidebar | `Ctrl + P` / `Ctrl + Shift + B` |
| Close document / reopen last closed file | `Ctrl + W` / `Ctrl + Shift + T` |
| Back / forward | `Alt + ←` / `Alt + →` |
| Find and replace / toggle focus mode | `Ctrl + F` / `Ctrl + Shift + F` |
| Save / save as / save all in this window | `Ctrl + S` / `Ctrl + Shift + S` / `Ctrl + Alt + S` |
| Undo / redo | `Ctrl + Z` / `Ctrl + Shift + Z` |
| Paste as plain text / as Markdown in Preview | `Ctrl + Shift + V` / `Ctrl + Alt + V` |
| Insert formula / toggle a task in Preview | `Ctrl + Shift + E` / `Ctrl + Enter` |

Reopening a closed file reads the current version from disk. It cannot recover discarded edits or documents that were never saved.

## Run from source

Use Node.js 22.12 or later.

```bash
git clone https://github.com/chenzhiyong1994/BeiyeMD.git
cd BeiyeMD
npm ci
npm run dev
```

## Validation

```bash
npm test
npm run check:workspace-ui
npx tsc -p tsconfig.main.json --noEmit
npx tsc -p tsconfig.preload.json --noEmit
npx tsc -p tsconfig.renderer.json --noEmit
npm run build
npm run check:find-replace-ui
```

`check:workspace-ui` checks the workspace structure statically. The last command requires a desktop session and launches the built app with a temporary user data directory. After dependency changes, run `npm run legal:notices` and review both third-party notices. See the [validation guide](AGENTS.md#最小验证).

For optional performance checks, set `BEIYEMD_BENCHMARK=1` when running the desktop check to measure typing latency in Source. After building, run `node scripts/check-workspace-performance.mjs` to measure startup and switching times and track memory use as documents open and close repeatedly.

## Packaging and releases

`npm run dist` generates notices, builds the app and writes packages to `release/`. Run `npm run dist:win` on Windows for the x64 installer or `npm run dist:mac` on macOS for both DMGs. To build a single Mac architecture, use `npm run dist:mac:arm64` or `npm run dist:mac:x64`. See the [packaging configuration](electron-builder.yml).

Pushing a `v*` tag triggers the [release workflow](.github/workflows/release.yml), which publishes installers and `SHA256SUMS.txt` with notes from `docs/releases/<tag>.md`. A manual run on a branch produces build artifacts only. The [Pages workflow](.github/workflows/pages.yml) publishes changes to `docs/` on `main` separately.

## License

BeiyeMD is available under the [MIT License](LICENSE). Packages include the [third-party notices](THIRD_PARTY_NOTICES.txt) and `ELECTRON_THIRD_PARTY_NOTICES.html`, a list of Electron component licenses generated at build time.
