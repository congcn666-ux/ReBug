# ReBug

[简体中文](README.zh-CN.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Changes](CHANGELOG.md)

[![MIT license, 240 successful local BugBench replays, v1.0.0](docs/images/status.svg)](scripts/benchmark/README.md)

**v1.0.0 is available on GitHub Releases** with desktop installers (Windows, macOS universal, Linux), Chrome/Firefox extension ZIPs, and package tarballs. Or run from source below.

ReBug turns a browser recording into a repeatable failure and a Playwright regression test. Start with a search box. A shopper types “苹果”, then “苹果手机”. The phone results appear first. A slow response for the old query replaces them with fruit. A screenshot shows the fruit, but leaves out which response arrived last.

ReBug records both inputs and the request boundaries between them. During replay, a network barrier can hold the older response until the newer one finishes. The minimizer tests which actions and response order constraints the failure needs.

![Two searches in Studio. The second response finishes first and the orange edge marks the required order.](docs/images/bb01-waterfall.png)

## Run the example

Use Node.js 24 and pnpm 11.7.0. Run from the repository root. The web demo only builds the CLI and its dependencies. Keep the first terminal running.

```sh
pnpm install --frozen-lockfile
pnpm exec turbo run build --filter=@rebug/cli...
pnpm --filter @rebug/engine exec playwright install chromium
pnpm demo
```

In another terminal, inspect the sample and replay it against the local BugBench app. The sample expects port 4174.

```sh
node packages/cli/dist/cli.mjs inspect examples/bugbench/fixtures/bb01.rebug
node packages/cli/dist/cli.mjs replay examples/bugbench/fixtures/bb01.rebug --mode mock
node packages/cli/dist/cli.mjs verify examples/bugbench/fixtures/bb01.rebug --target "http://127.0.0.1:4174?mode=fixed" --runs 5
node packages/cli/dist/cli.mjs studio examples/bugbench/fixtures/bb01.rebug --web --no-open
```

Expect `REPRODUCED` on the buggy page and `FIXED` on the five-run check. Open the single-use link printed by the last command in your own browser. Keep it private. Stop each service with Ctrl+C.

In a project with `@rebug/cli` already installed, use `npx --no-install rebug --help`. The executable is named `rebug`. Until `@rebug/cli` is published to the npm registry, use the source checkout commands above or the release tarballs to avoid downloading an unrelated package.

### Run Desktop Studio

Follow the [platform setup](CONTRIBUTING.md#development) and run `pnpm build` from the repository root. On Windows, launch `apps/studio-desktop/src-tauri/target/release/rebug-studio.exe` and drop `examples/bugbench/fixtures/bb01.rebug` into the window while the demo server is running. The local MSI and setup EXE are under `target/release/bundle/` in the same Tauri project. See [distribution](CONTRIBUTING.md#distribution) for runtime prerequisites and package checks.

## From a recording to a regression test

| When you need to… | Use |
| --- | --- |
| Explain why a stale response won | Open Studio's waterfall and inspect the triggering input and completion order. |
| Eliminate unrelated actions | Run `rebug minimize case.rebug -o case.min.rebug` against the running app. |
| Share a test with another project | Run `rebug generate case.min.rebug -o case.spec.ts`. Copy the test into a Playwright project with access to the target app. |
| Check a candidate fix | Run `rebug verify case.rebug --target https://staging.example.test --runs 5` against an authorized test environment. |

The **oracle** defines what counts as the bug. A check for fruit alone can pass after just one search. For minimization, check that the input still says “苹果手机” while fruit appears. The [race fixture](packages/engine/tests/e2e/minimizer-fixtures.ts) shows this stronger condition.

A replay reports `REPRODUCED`, `NOT_REPRODUCED` or `INVALID`. If the path breaks, verification reports `BROKEN_TEST` and exits with code 2. A surviving failure returns 1. Only all successful verification rounds return 0. Generated tests check for the corrected behavior, so they should fail on the original bug.

### Capture your own case

Build with `pnpm --filter @rebug/extension build`. In Chrome or Edge, enable developer mode on the extensions page and load `packages/extension/.output/chrome-mv3` unpacked. For Firefox, run `pnpm --filter @rebug/extension build:firefox` and load the built `firefox-mv2/manifest.json` from the same output directory as a temporary add-on. Reload a test tab, reproduce the issue, select the incorrect element if needed, and review redactions before exporting. For an app you control, the [SDK](packages/sdk/src/index.ts) exposes `initReBug` and `captureBugReport`.

Use disposable accounts. Mock mode still loads the site and unmatched traffic may reach it. Live mode sends real requests. Review [the trust boundaries](SECURITY.md) before opening a recording or sharing an archive.

## How the pieces fit

```mermaid
flowchart LR
  E[Extension or SDK] --> C[Capture session]
  C --> P[Privacy filters]
  P --> B[.rebug archive]
  B --> R[Playwright replay]
  R --> M[Minimizer]
  M --> G[Standalone spec]
  R --> V[Fix verification]
  UI[Web or Tauri Studio] --> H[Loopback Hono service]
  H --> R
  CLI[CLI] --> R
```

In the [local benchmark](scripts/benchmark/README.md), each of six scenarios reproduced 20 times in each mode. BB-03 went from 35 actions to 4 with a checkout checkpoint, or 5 from the full initial state. All 12 generated test pairs detected the original bug and passed on the fix. These results cover synthetic fixtures on Windows. [Roadmap and acceptance criteria](docs/04-开发路线图与验证方案.md) · [MIT license](LICENSE)
