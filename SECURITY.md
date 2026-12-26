# Security policy

## Report a suspected issue

Use the repository's private vulnerability reporting option if it is enabled. Otherwise, contact a maintainer through an existing private project channel. If you have no private route, request a secure contact method without describing the issue publicly. Do not post recordings, exploit details, account data, startup links or tokens in public issues.

Include the affected commit and platform, what you expected, what happened and the smallest synthetic example you can share safely. Say whether the issue involves capture, export, replay, generated tests or the desktop host. During development, security fixes target the current source tree. No stable 1.0 release has been published.

## Trust boundaries

- **Recording.** The extension can access page content and network data. Use a dedicated test profile. Pause recording on sensitive pages. The SDK runs inside the application and shares its trust boundary.
- **Redaction.** Local filters mask known patterns and reuse aliases across fields. Custom identifiers, free text, images, cookies and unusual payloads can still reveal information. Review the archive, audit report, screenshots, traces and generated source independently. Keep originals private.
- **Execution.** A recording can direct a browser to a site, restore state, submit forms or execute a custom page predicate. Mock replay still navigates to the target and can forward unmatched requests. Live replay, minimization and repeated verification can cause repeated writes. Use a disposable environment, restrict network access and supply synthetic credentials. Do not run untrusted recordings.
- **Local code.** A project configuration or plugin can execute with the privileges of the Node process. Review the working directory and any generated TypeScript before running them. A browser context does not isolate host plugins.
- **Workspace.** Studio stores JSON metadata, recordings and run artifacts in `~/.rebug` by default. Set `REBUG_HOME` to choose a protected directory. Files rely on OS permissions and are not encrypted by ReBug. Review backups and synchronized folders before choosing a location.
- **Transport.** Hono binds to `127.0.0.1`. The service checks the origin and a random 32-byte session credential. Web Studio exchanges a single-use link for that credential. WebSocket URLs also carry it. Do not proxy Studio to a network interface, capture URLs in telemetry or share terminal output. Stop the server if a link or session may have leaked.

## Before distributing an artifact

Build Studio through `pnpm --filter @rebug/studio-desktop build`. The wrapper remaps the build user's home, workspace and Rust toolchain paths in Rust diagnostics and checks the release executable, packaged engine and web assets for those paths. Direct Cargo or Tauri commands skip this check. Inspect the final unpacked installer separately, including any files added by the bundler. Keep local debug symbols private.

Review tracked files, all reachable Git refs and author metadata. Run a secret scanner with redaction enabled, classify test fixtures rather than suppressing broad paths, and inspect the unpacked packages. A clean current tree cannot erase earlier commits. Rotate actual exposed credentials first, then coordinate any history rewrite with repository owners. Keep release and visibility decisions separate.
