# ReBug

**Deterministic Web Bug Reproduction, Delta-Debugging Minimization, and Playwright Regression Test Generator**

[English](README.md) · [简体中文](README.zh-CN.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Changelog](CHANGELOG.md)

[![License: MITNC-1.0 | BugBench 240/240 | v1.1.0](docs/images/status.svg)](scripts/benchmark/README.md)

ReBug turns a live browser recording into a **repeatable local Playwright execution**, automatically **minimizes** long click paths and async race conditions down to the exact triggering steps, and compiles the failure into a **standalone Playwright regression test** (`.spec.ts`).

Instead of guessing from screenshots or passive session-replay videos, ReBug actually re-runs the user's actions and controls network response timing in a real local browser—so you can reproduce intermittent async race conditions deterministically, set breakpoints in your local dev server, and verify your fix automatically.

![ReBug Studio — Race Waterfall showing two search requests where the second response finishes first and triggers a response inversion.](docs/images/studio-waterfall-en.png)

---

## Why ReBug?

| Capability | Screenshots / Bug Reports | Passive Session Replay (rrweb / Video) | **ReBug** |
| :--- | :--- | :--- | :--- |
| Re-runs against your local code & breakpoints | No | No (DOM playback only) | **Yes (real Playwright browser)** |
| Deterministically reproduces async race conditions | No | No | **Yes (Action-Network Barrier scheduler)** |
| Auto-minimizes 30+ step paths to minimal steps | No | No | **Yes (3-stage dependency-aware `ddmin`)** |
| Local-first PII redaction with consistent pseudonyms | Manual | Often cloud-side | **Yes (100% local L1/L2/L3 redaction)** |
| Exports standalone Playwright `.spec.ts` tests | No | No | **Yes (zero external runtime dependencies)** |
| Verifies fixes across repeated worst-case runs | Manual | No | **Yes (`rebug verify --runs N`)** |

### Core Features

- **Non-Invasive Capture (Extension & SDK)**: Chrome/Edge (MV3) and Firefox (MV2) browser extension with a segmented ring buffer and Shadow DOM Element Picker, plus a zero-dependency embeddable JS SDK (`@rebug/sdk`, < 25 KB gzipped).
- **Local-First Privacy Redaction**: Masks passwords at capture time, strips auth headers/cookies, and replaces PII (emails, phone numbers, IDs, credit cards, JWTs) with format-valid, session-consistent pseudonyms before exporting `.rebug` archives.
- **Deterministic Replay & Race Barriers**: Preserves request boundaries between inputs and uses an Action-Network Barrier Coordinator (Mock & Live-Proxy modes with deadlock protection) to reproduce stale-response overwrites and double-submit races reliably.
- **Dependency-Aware Minimization (`ddmin`)**: Automatically prunes checkpoints, strips unrelated actions and requests in parallel browser contexts, and relaxes unnecessary response-order edges to isolate the minimal `.min.rebug`.
- **Zero-Dependency Playwright Export & Fix Verification**: Generates formatted TypeScript `@playwright/test` files with inverted assertions and runs multi-round verification (`FIXED` / `STILL_FAILING` / `BROKEN_TEST`).
- **Desktop & Web Studio (Bilingual EN / 简体中文)**: Native Tauri v2 desktop app (Windows, macOS Universal, Linux) and browser-based Web Studio with interactive SVG race waterfalls, live replay logs, convergence charts, and privacy audits. Automatically detects your system language (`English` / `简体中文`) and lets you switch anytime in **Settings**.

---

## Installation & Deployment

### Option 1: Download Prebuilt Releases (Recommended)

Download the latest binaries from the **GitHub Releases** page:

| Platform / Target | Package | Notes |
| :--- | :--- | :--- |
| **Windows** | `ReBug Studio_*_x64-setup.exe` / `.msi` | Requires Node.js 20+ and Edge/Chrome or Playwright Chromium |
| **macOS (Apple Silicon & Intel)** | `ReBug Studio_*_universal.dmg` | Universal binary (`arm64` + `x86_64`), requires Node.js 20+ |
| **Linux** | `ReBug Studio_*_amd64.deb` / `.AppImage` | Requires Node.js 20+ and WebKitGTK 4.1 (for `.deb`) |
| **Chrome / Edge Extension** | `rebugextension-*-chrome.zip` | Unzip and load unpacked in `chrome://extensions` (Developer Mode) |
| **Firefox Extension** | `rebugextension-*-firefox.zip` | Load `manifest.json` as a temporary add-on in `about:debugging` |
| **CLI & Packages (Offline)** | `rebug-*-*.tgz` | Verify integrity with `SHA256SUMS` |

After launching **ReBug Studio**, drag and drop any `.rebug` archive into the window—or double-click `.rebug` files directly once installed.

### Option 2: Run from Source (CLI, Web Studio & Local Demo)

**Prerequisites**: Node.js 24 (or 20+), pnpm 11.7.0. (Rust is only required if building the Tauri desktop app.)

```sh
git clone https://github.com/congcn666-ux/ReBug.git
cd ReBug
pnpm install --frozen-lockfile
pnpm exec turbo run build --filter=@rebug/cli...
pnpm --filter @rebug/engine exec playwright install chromium
```

Start the included **BugBench** interactive demo app in Terminal 1:

```sh
pnpm demo
```

In Terminal 2, inspect, replay, minimize, verify, and open Web Studio against the sample search-race recording:

```sh
# 1. Inspect archive metadata, race edges, and redaction summary
node packages/cli/dist/cli.mjs inspect examples/bugbench/fixtures/bb01.rebug

# 2. Replay deterministically in Mock mode (expect REPRODUCED)
node packages/cli/dist/cli.mjs replay examples/bugbench/fixtures/bb01.rebug --mode mock

# 3. Verify a candidate fix across 5 runs (expect FIXED)
node packages/cli/dist/cli.mjs verify examples/bugbench/fixtures/bb01.rebug --target "http://127.0.0.1:4174?mode=fixed" --runs 5

# 4. Generate a standalone Playwright regression test
node packages/cli/dist/cli.mjs generate examples/bugbench/fixtures/bb01.rebug -o bb01.spec.ts

# 5. Launch local Web Studio (open the single-use URL printed in your browser)
node packages/cli/dist/cli.mjs studio examples/bugbench/fixtures/bb01.rebug --web --no-open
```

### Option 3: Build Desktop Studio & Browser Extensions Locally

See [Contributing & Platform Setup](CONTRIBUTING.md#development) for Rust/WebView2/Xcode/WebKitGTK prerequisites, then run:

```sh
# Full workspace build (including Tauri v2 desktop installers)
pnpm build

# Build browser extensions (Chrome/Edge MV3 & Firefox MV2)
pnpm --filter @rebug/extension build
pnpm --filter @rebug/extension build:firefox
```

#### Record and review a bug with the source build

These steps use the current source tree. The v1.1.0 extension downloads predate the changes below.

1. Load `packages/extension/.output/chrome-mv3` as an unpacked extension. For Firefox, use `packages/extension/.output/firefox-mv2/manifest.json` as a temporary add-on. Reload the web page you want to test.
2. Reproduce the issue in one tab. The default recording window is 60 seconds. Changing the window retains events that still fit. A full page load starts a new recording, while navigation within a single-page app stays in the same recording. Export before reloading or closing the tab. Recordings live in memory and can also be lost if the browser stops the extension worker.
3. For a visible defect without a thrown error, choose **Pick an element** while recording. Click the affected element or use **Tab** and **Enter**, then confirm the condition. **Esc** cancels. Pause to freeze the recording before review. Pending requests are discarded on pause.
4. Add an optional title and choose **Preview**. The preview reflects the current recording and settings. Redaction exceptions may preserve sensitive values. Error screenshots are captured locally and excluded from exports by default. If you opt in, the image is **not redacted**. Inspect the archive before sharing it.
5. Choose **Export .rebug**, then open the file in Studio. Switching tabs resets the title, exceptions and preview. **Clear** asks for confirmation before removing the current recording.

### Option 4: Embed the Capture SDK in Your Web App

```ts
import { initReBug, captureBugReport } from '@rebug/sdk';

initReBug({
  windowMs: 60_000,
  locale: 'auto', // 'auto' (follow browser), 'en', or 'zh-CN'
  showWidget: true,
});

// Or trigger export programmatically:
// const { bytes, report } = await captureBugReport({ title: 'checkout-race' });
```

---

## Working with recordings in Studio

These controls are available in the current source build. The v1.1.0 installers predate these changes.

- Drop several `.rebug` files into Web Studio. A damaged file gets its own error and the remaining files continue importing. Studio opens the last successful import.
- Press **Ctrl+K** (**⌘K** on macOS) to search by recording name or site. Combine the search with a verification status, then press **Enter** to open the first match. **Esc** clears the filters.
- In **Race Waterfall**, try `GET search 200` to find successful search requests. Terms can match the URL, method, status or request ID. **Enter** and **Shift+Enter** cycle through multiple matches. **Ctrl+Enter** or **⌘Enter** opens details. The timeline keeps the other requests and race edges in view.
- Switch recordings during a run and return to its console to check progress or cancel. Studio keeps active runs and up to eight recent results in the current window. Reloading clears this view.
- If the event stream drops, Studio retries automatically. If the connection stays down, choose **Reconnect** before starting another run. A partial log can still have a saved final result.

## Language & Settings

ReBug Studio, the Browser Extension, and the SDK all support **English** and **Simplified Chinese (`简体中文`)**:

- **Automatic Detection**: Defaults automatically to Chinese on Chinese system locales (`zh*`) and English on all other locales.
- Open **Settings** in Studio or the language menu in the extension to follow the system language or select **English** or **简体中文**.
- In the current source build, **Settings → Appearance → System** follows light and dark mode changes. The toolbar toggle selects a fixed theme. If local storage is unavailable, changes last until you reload.

---

## Architecture

```mermaid
flowchart LR
  E[Browser Extension / SDK] --> C[Ring Buffer Capture]
  C --> P[Local L1/L2/L3 Redaction]
  P --> B[.rebug Archive]
  B --> R[Playwright Replay + Network Barrier]
  R --> M[3-Stage ddmin Minimizer]
  M --> G[Standalone Playwright .spec.ts]
  R --> V[Multi-Run Fix Verifier]
  UI[Tauri Desktop / Web Studio] --> H[Loopback Hono + WS Engine]
  H --> R
  CLI[ReBug CLI] --> R
```

### Monorepo Packages

| Package / App | Role |
| :--- | :--- |
| `packages/protocol` | `.rebug` ZIP codec, Zod schemas, blob deduplication, causal graph builder |
| `packages/privacy` | Local three-layer PII scanner and session-consistent pseudonymizer |
| `packages/capture-core` | Logical clock, non-invasive `fetch`/`XHR`/nav hooks, multi-strategy locators, epoch ring buffer |
| `packages/extension` | WXT cross-browser extension (Chrome/Edge MV3 & Firefox MV2) with Element Picker |
| `packages/sdk` | Zero-dependency embeddable capture widget and programmatic API |
| `packages/engine` | Action normalizer, FIFO request matcher, barrier coordinator, 3-state oracle, minimizer, verifier, plugins |
| `packages/codegen` | Test IR and standalone Playwright `.spec.ts` generator |
| `packages/server` | Loopback-only (`127.0.0.1`) Hono + WebSocket engine with 32-byte session token & atomic file store |
| `packages/cli` | `rebug` CLI (`inspect`, `replay`, `minimize`, `generate`, `verify`, `studio`, `init`) |
| `apps/studio-ui` | React 19 + Tailwind + SVG race waterfall UI (EN / 简体中文) |
| `apps/studio-desktop` | Tauri v2 native desktop host with `.rebug` file association and process cleanup |
| `examples/bugbench` | 6 synthetic bug scenarios (search race, tab race, deep form crash, dirty storage, PII logic, double submit) |

---

## Quality & Security

- **Verification**: In the [BugBench benchmark](scripts/benchmark/README.md), all 6 scenarios reproduce 20/20 times in both Mock and Live-Proxy modes (240/240 total), BB-03 minimizes from 35 steps to 4 steps with a checkout checkpoint (5 from scratch), all 12 generated `.spec.ts` test pairs fail on the buggy app and pass on the fix, and local PII redaction passes with zero leaks.
- **Security**: Local engine binds exclusively to `127.0.0.1` with per-session 32-byte Bearer authentication and strict Origin checks. Always review redaction reports and [SECURITY.md](SECURITY.md) before sharing recordings or running untrusted archives.

---

## License

This project is licensed under the **[MIT + NO CLAUDE License (MITNC-1.0)](LICENSE)** (`SPDX-License-Identifier: LicenseRef-MITNC-1.0`), a source-available license that grants permissive MIT-style rights to everyone except Anthropic, PBC and its affiliates, crawlers, and training pipelines. See [LICENSE](LICENSE) for full terms.
