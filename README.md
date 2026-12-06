# tabby-command-hub

A persistent bottom **Command Hub** and resizable **Manual Command Compose Bar** plugin for [Tabby](https://tabby.sh/), styled with translucent rounded-rectangle glass controls.

## Features

- **Persistent Bottom Quick Command Bar**: Fixed at the bottom of the Tabby window, tracking split-pane focus automatically.
- **Drag & Drop Sorting & Cross-Group Move**: Reorder commands by dragging directly on the bar, or drag a command over the group dropdown to move it into another group.
- **Resizable Manual Compose Bar**: Multiline input (`Enter` to send, `Shift+Enter` for newline), drag-to-resize height handle, segmented target switcher (`Current Terminal` / `All in Current Tab`), and broadcast to all tabs (`Shift+Click`).
- **Command History Lookup**: Press `↑` / `↓` inside the input box, or click the `↑` button to open a searchable history popover.
- **Dynamic Variables & Escapes**: Supports `{{name:default}}` prompts, multiline delays, `\x03` (Ctrl+C), and `\p(ms)` pauses.
- **Safety Controls**: Per-command color tint, optional auto-enter (`\r`), and confirmation prompt for high-risk or multi-terminal commands.
- **Auto Profile Matching**: Bind regex rules to command groups to auto-switch when changing tabs or panes.
- **Cross-Platform Import / Export**:
  - Xshell (`.qbl` / `.qblx` archive, auto UTF-16 LE / UTF-8 / GB18030 detection)
  - MobaXterm (`MobaXterm.ini` / `.mobaconf` / `.mxtmacros`)
  - SecureCRT (`ButtonBarV4.ini` / `ButtonBarV5.ini` / Export Settings `.xml`)
  - `tabby-quick-cmds` (one-click migration from `config.yaml`)
  - JSON / CSV import & export
- **Bilingual UI**: Switch between 简体中文 and English live in Settings.

## Installation

1. Open Tabby **Settings → Plugins**.
2. Search for `tabby-command-hub` and click **Install**.
3. Restart Tabby.

## Hotkeys

- `Ctrl+Shift+B` — Collapse / Expand Command Hub
- `Ctrl+Shift+M` — Show / Hide Manual Compose Bar

## Local Setup & Safe `.env` Workflow

Sensitive credentials (`NPM_TOKEN`) are managed exclusively via `.env` (which is ignored by Git and npm) and are **never** written into repository files or build artifacts.

> **Privacy note:** `PACKAGE_NAME`, `GITHUB_USERNAME`, `GITHUB_REPO`, and `AUTHOR_NAME` are written into `package.json` and `LICENSE` by `npm run apply:env` and **will be public** on GitHub and npm. Use a public handle instead of a private real name or email.

```bash
# 1. Create your local .env from the template
cp .env.example .env
# Edit .env and fill in GITHUB_USERNAME / GITHUB_REPO / PACKAGE_NAME / NPM_TOKEN

# 2. Apply non-secret metadata (package name, author, repo URLs)
npm run apply:env

# 3. Enable local pre-commit secret check hook (after `git init`)
npm run setup:hooks

# 4. Install & build
npm install --legacy-peer-deps
npm run check:secrets
npm run build
```

### Publishing Safely

- **Option A — GitHub Actions Auto-Publish (Recommended)**:
  - **Method 1 (OIDC Trusted Publishing — Zero Token, Recommended):** Configure Trusted Publisher on `npmjs.com` for your repo and `.github/workflows/publish.yml`. Ensure `NPM_TOKEN` is **not** set in GitHub Actions Secrets (if set, the workflow uses `NPM_TOKEN` instead of OIDC).
  - **Method 2 (Granular Access Token):** Fill `NPM_TOKEN` in local `.env` and run `npm run sync:gh-secret` (reads `NPM_TOKEN` via stdin and sets GitHub Actions Secret without exposing it in shell history).
  - Release by pushing a version tag (or creating a Release with tag `vX.Y.Z` on GitHub):
    ```bash
    npm version patch
    git push origin main --follow-tags
    ```
- **Option B — Local Publish Using `.env`**:
  ```bash
  npm run publish:local
  ```
  Uses a temporary `.npmrc` inside the OS temp directory and deletes it immediately after publishing.

## License

MIT
