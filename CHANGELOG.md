# Changelog

## v1.0.0 (2026-12-26)

### Studio and local services

- Added an atomic file workspace, a loopback HTTP and WebSocket service, and a single-use web launch link.
- Added timeline inspection, replay controls, fix comparisons, minimization progress, redaction review and Playwright export.
- Added a Tauri v2 Windows build with file associations, native dialogs, single-instance opening and process cleanup. The CLI can launch Studio or serve the web interface.
- Start the local engine alongside the WebView and load replay and formatting modules on demand. Startup errors distinguish missing files and invalid connection details without displaying credentials.

### Reliability and distribution

- Handled late live response failures during cancellation. A failed request can no longer leave an unobserved rejected fetch behind a released gate.
- Kept generated double-submit tests progressing when a fix disables the button until the first response finishes.
- Added six-scenario replay measurements, independent regression-test checks, capture overhead samples and packaging workflows. See the [benchmark procedure](scripts/benchmark/README.md).
- Added non-publishing packaging checks for Windows, macOS, Linux, extensions and npm packages.

## v0.3.0-track3

- Added checkpoint pruning, action minimization and response order analysis.
- Added standalone Playwright generation, repeated fix verification, project plugins and the corresponding CLI commands.

## v0.2.0-track2

- Added browser state restoration, semantic actions, request matching, response barriers and three-state replay results.
- Added CLI initialization, inspection and replay.

## Earlier development

- Established the recording format, local redaction, browser capture hooks, extension, embeddable SDK and six BugBench scenarios.
