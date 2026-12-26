# ReBug

[English](README.md) · [参与开发](CONTRIBUTING.md) · [安全说明](SECURITY.md) · [更新记录](CHANGELOG.md)

[![MIT 许可，BugBench 本地重放 240 次通过，v1.0.0](docs/images/status.svg)](scripts/benchmark/README.md)

**v1.0.0 已发布至 GitHub Releases**，提供 Windows、macOS 通用版、Linux 桌面安装包、Chrome / Firefox 扩展 ZIP 与子包归档；也可以按下方步骤从源码直接试用。

搜索框里先输入“苹果”，再输入“苹果手机”。手机列表刚显示出来，就被迟到的水果列表覆盖了。截图能拍到错误结果，却很难告诉开发者怎么触发它。

ReBug 会保留两次输入之间发出的请求。重放时，它可以等第二个响应完成后再放行第一个响应。约简器逐步删除无关操作和时序约束，找出复现问题所需的步骤，最后生成可以放入项目的 Playwright 回归测试。

![BB-01 的两次搜索。第二个请求先结束，橙色连线表示必须保留的响应顺序。](docs/images/bb01-waterfall.png)

## 在本机跑通一次

准备 Node.js 24 和 pnpm 11.7.0。在仓库根目录执行以下命令。Web 示例只构建 CLI 及其依赖，不需要 Rust。启动后保留这个终端。

```sh
pnpm install --frozen-lockfile
pnpm exec turbo run build --filter=@rebug/cli...
pnpm --filter @rebug/engine exec playwright install chromium
pnpm demo
```

另开终端，查看录制包、重放缺陷、验证修复，再打开工作台。样本使用本机 4174 端口。

```sh
node packages/cli/dist/cli.mjs inspect examples/bugbench/fixtures/bb01.rebug
node packages/cli/dist/cli.mjs replay examples/bugbench/fixtures/bb01.rebug --mode mock
node packages/cli/dist/cli.mjs verify examples/bugbench/fixtures/bb01.rebug --target "http://127.0.0.1:4174?mode=fixed" --runs 5
node packages/cli/dist/cli.mjs studio examples/bugbench/fixtures/bb01.rebug --web --no-open
```

缺陷版应返回 `REPRODUCED`，修复版连续验证五次后应返回 `FIXED`。把最后一条命令输出的一次性链接粘贴到自己的浏览器中，打开“竞态瀑布图”。请勿分享启动链接。结束时在各终端按 Ctrl+C。

如果项目已安装 `@rebug/cli`，可运行 `npx --no-install rebug --help`。其中 `rebug` 是命令名。在 `@rebug/cli` 正式上架 npm 之前，请使用上面的源码命令或 GitHub Releases 中的 `.tgz` 归档，以免下载无关的同名包。

### 试用桌面工作台

按[开发环境说明](CONTRIBUTING.md#development)安装平台依赖，在仓库根目录运行 `pnpm build`。Windows 用户可直接打开 `apps/studio-desktop/src-tauri/target/release/rebug-studio.exe`，保持演示服务运行，把 `examples/bugbench/fixtures/bb01.rebug` 拖入窗口。本地生成的 MSI 和安装程序位于同一 Tauri 工程的 `target/release/bundle/` 下。运行依赖和打包检查见[分发说明](CONTRIBUTING.md#distribution)。

## 把现场变成回归测试

| 需要解决的问题 | 操作 |
| --- | --- |
| 旧结果为什么覆盖新结果 | 在瀑布图中点选请求，核对触发它的输入以及响应顺序。 |
| 录制路径太长 | 保持目标站点可访问，运行 `rebug minimize case.rebug -o case.min.rebug`。 |
| 修复后怎样防止回归 | 运行 `rebug generate case.min.rebug -o case.spec.ts`，将文件放入能访问目标站点的 Playwright 项目。 |
| 如何重复验收候选修复 | 在授权测试环境运行 `rebug verify case.rebug --target https://staging.example.test --runs 5`。 |

约简前请先核对**缺陷判定条件**。只检查列表包含“红富士苹果”，输入一次“苹果”也能满足。要定位竞态，还需要检查输入框仍为“苹果手机”。[竞态测试固件](packages/engine/tests/e2e/minimizer-fixtures.ts)展示了这个条件。

重放结果分为已复现、未复现和流程无效。定位失败或操作中断时，验证命令返回 `BROKEN_TEST`，退出码为 2。仍有失败时退出码为 1，全部轮次通过才返回 0。导出的测试断言修复后的行为，预期在缺陷版失败。

### 录制自己的案例

执行 `pnpm --filter @rebug/extension build`。在 Chrome 或 Edge 的扩展管理页开启开发者模式，加载已解压的 `packages/extension/.output/chrome-mv3`。Firefox 用户执行 `pnpm --filter @rebug/extension build:firefox`，在临时加载附加组件时选择同一输出目录下的 `firefox-mv2/manifest.json`。

刷新测试标签页，复现缺陷。没有报错时可用“点选页面异常元素”标注错误结果，核对脱敏报告后导出。自有站点也可使用 [SDK](packages/sdk/src/index.ts) 的 `initReBug` 和 `captureBugReport`。

请使用一次性测试账号。Mock 模式仍要加载站点，未匹配的请求可能发到真实服务。Live 模式会实际访问后端。打开他人的录制包或分享文件前，请阅读[安全说明](SECURITY.md)。

## 架构

```mermaid
flowchart LR
  E[扩展或 SDK] --> C[环形录制]
  C --> P[本地脱敏]
  P --> B[.rebug 归档]
  B --> R[Playwright 重放]
  R --> M[约简]
  M --> G[独立回归测试]
  R --> V[修复验证]
  UI[Web 或 Tauri 工作台] --> H[本地 Hono 服务]
  H --> R
  CLI[命令行] --> R
```

[本地评测](scripts/benchmark/README.md)覆盖六个合成场景，每个场景在两种模式下各复现 20 次。BB-03 有结算页检查点时能从 35 步约简到 4 步，从完整初始状态开始需要 5 步。12 组生成测试均在缺陷版命中目标错误，在修复版通过。上述数据来自 Windows 本机，适用范围见[验收方案](docs/04-开发路线图与验证方案.md)和 [MIT 许可](LICENSE)。
