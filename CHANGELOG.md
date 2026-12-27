# Changelog

## v1.2.0 (2026-12-27)

- Fixed input and request ordering during capture. Added an end-to-end test that replays an exported search race against both buggy and fixed pages.
- Updated the bilingual recorder, keyboard element picker and clear confirmation. Each document now has its own recording. Export before a full reload.
- Redaction now covers report titles and download names. Extension screenshots are excluded by default. Opting in includes the unredacted image.

- Studio now reports individual import errors, retries failed loads and ignores stale responses when switching recordings.
- Added workspace status filters, keyboard search, a narrow-screen workspace dialog and a system appearance option.
- Added request search and keyboard navigation to the race waterfall without hiding related requests.
- Active runs stay accessible across recording switches. Studio resumes interrupted event streams, flags incomplete logs and can recover saved outcomes.

## v1.1.0 (2026-12-26)

### Internationalization & Settings

- Added full English and Simplified Chinese (`简体中文`) localization across ReBug Studio (Web & Desktop), the Browser Extension (Popup, SidePanel, Element Picker), and the embeddable SDK.
- Added automatic system language detection (Chinese locales default to `简体中文`; all other locales default to `English`).
- Added a **Settings** dialog in ReBug Studio allowing instant switching between **Follow System**, **English**, and **简体中文**, as well as theme preferences and local engine info.
- Localized desktop host error messages and updated E2E suites to verify both locales automatically.

### Documentation & Licensing

- Relicense project under **MIT + NO CLAUDE License (MITNC-1.0)** (`LicenseRef-MITNC-1.0`).
- Refreshed bilingual English and Chinese READMEs with matching English and Chinese Studio screenshots, deployment guides, and repository metadata.
- Added GitHub issue and pull request templates and excluded internal development artifacts via `.gitignore`.

## v1.0.0 (2026-12-26)

### Initial Release

- **Capture & Privacy**: `.rebug` archive format, causal dependency graph builder, local L1/L2/L3 redaction with session-consistent pseudonymization, non-invasive `fetch`/`XHR`/navigation hooks, WXT Chrome/Edge & Firefox extension with Shadow DOM Element Picker, and zero-dependency embeddable SDK.
- **Replay, Minimization & Codegen**: Action normalizer preserving request boundaries, FIFO request matcher, Action-Network Barrier coordinator (Mock & Live-Proxy modes), three-state Bug Oracle (`REPRODUCED` / `NOT_REPRODUCED` / `INVALID`), three-stage dependency-aware `ddmin` minimizer, standalone Playwright `.spec.ts` generator, multi-run `FixVerifier`, plugin loader, and `rebug` CLI.
- **Studio & Desktop**: Atomic filesystem workspace, loopback Hono + WebSocket service, interactive SVG race waterfall, live replay console, fix verification comparison view, convergence workbench, privacy audit report, and Tauri v2 desktop builds for Windows, macOS Universal, and Linux.
