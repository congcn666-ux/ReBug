# Contributing to ReBug

Start with [the local demo](README.md#run-the-example). If you are investigating a bug, include a minimal, synthetic example, the expected and actual outcome, the replay mode and the operating system. Follow [the security policy](SECURITY.md) for anything sensitive.

## Development

Use Node.js 24, pnpm 11.7.0 and a stable Rust toolchain. For the full build, Windows needs the MSVC build tools and WebView2. macOS requires Xcode command line tools. Linux needs the WebKitGTK 4.1 development packages and the other libraries listed in the [release workflow](.github/workflows/release.yml).

```sh
pnpm install --frozen-lockfile
pnpm --filter @rebug/engine exec playwright install chromium
pnpm build
pnpm typecheck
pnpm test
pnpm run test:e2e
pnpm benchmark
```

Use the filtered build in the README for a web-only setup. A focused engine change can be checked with `pnpm --filter @rebug/engine typecheck` and `pnpm exec vitest run packages/engine`. Rebuild changed libraries before testing a consumer that imports their distribution files.

| Location | Responsibility |
| --- | --- |
| `packages/protocol`, `privacy` | Archive types, validation, causal graph and pseudonyms |
| `packages/capture-core`, `extension`, `sdk` | Browser hooks, ring buffer and recording interfaces |
| `packages/engine`, `codegen` | Replay, minimization, verification and Playwright export |
| `packages/server`, `cli` | Loopback service, file workspace and commands |
| `apps/studio-ui`, `apps/studio-desktop` | Shared interface and Tauri host |
| `examples/bugbench`, `scripts/benchmark` | Synthetic fixtures and [quality checks](scripts/benchmark/README.md) |

The ordinary E2E suite uses headless browsers. Run the Windows native check separately with `python apps/studio-desktop/scripts/windows-qa.py` after building the desktop app. Close your own Studio instance first. The launcher creates an isolated desktop and does not switch to it. Do not force the native test onto the active desktop.

## Pull requests

1. Start a focused branch. Keep unrelated formatting and generated bundles out of the change.
2. Include a small regression test. Preserve request boundaries between inputs and distinguish a broken replay from a passing verification.
3. Use a short conventional commit message such as `fix(engine): release cancelled requests [T37]`. Keep large changes reviewable.
4. Explain the observed failure, approach, commands run and remaining limits. For UI changes, include a screenshot with synthetic data. Never attach a real customer recording to an issue or PR.

## Distribution

This checkout is for local evaluation. No public binaries are required. The Windows build places an MSI and an NSIS installer under `apps/studio-desktop/src-tauri/target/release/bundle/`. Run `pnpm --filter @rebug/studio-desktop build` after the web and server dependencies are built. Studio needs Node.js on PATH and a supported browser. You can point the CLI at the local executable with `REBUG_DESKTOP_PATH`.

To prepare distribution files, run `pnpm run pack:release`, `pnpm --filter @rebug/extension run zip` and `pnpm --filter @rebug/extension run zip:firefox`. Inspect `artifacts/npm/` and `packages/extension/.output/`. The Firefox ZIP is unsigned. Do not distribute local source archives or assume a browser store has reviewed them.

For a packaging check, select a **branch** in the [release workflow](.github/workflows/release.yml) and leave the input at `check-only`. The workflow builds Windows MSI and NSIS, a universal macOS DMG, Linux DEB and AppImage, two extension ZIPs and eight npm tarballs. Branch checks skip uploads and publication. Review the installer sizes and both macOS architectures in the logs. A successful build does not establish that an installer was signed or tested on a clean machine.

Maintain separate approval for publication. A version tag triggers CI, artifact uploads and offline npm dry runs. Treat uploads in a public repository as public. Before tagging, verify the source version, history, package contents and release files. Configure the release environment and npm trusted publishing for every package. To publish, an authorized maintainer must separately select the stable tag and enter its exact name in the workflow.
