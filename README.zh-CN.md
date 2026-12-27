# ReBug

**Web Bug 确定性自动复现、分层约简与 Playwright 回归测试生成工具**

[English](README.md) · [简体中文](README.zh-CN.md) · [参与贡献](CONTRIBUTING.md) · [安全说明](SECURITY.md) · [更新记录](CHANGELOG.md)

[![许可证：MITNC-1.0 | BugBench 240/240 | v1.2.0](docs/images/status.svg)](scripts/benchmark/README.md)

ReBug 能将浏览器中的一次现场录制转化为**可稳定重跑的本地 Playwright 复现流程**，自动把冗长的点击路径和异步竞态**约简**为触发缺陷的最小步骤，并一键编译为**零外部依赖的 Playwright 回归测试（`.spec.ts`）**。

相比截图或只能“看视频回放”的录屏工具，ReBug 会在你本机真实浏览器与本地开发服务中重新执行用户操作并精确调度网络响应顺序——帮你稳定复现难以捉摸的异步竞态 Bug、随时打断点调试，并在修复后自动压测验证。

![ReBug Studio — 竞态瀑布图直观呈现两次搜索请求的先后耗时与橙色响应倒置连线。](docs/images/studio-waterfall-zh.png)

---

## 为什么选择 ReBug？

| 能力维度 | 传统截图 / 文字提单 | 录屏回放工具 (rrweb / Video) | **ReBug** |
| :--- | :--- | :--- | :--- |
| 在本地真实代码与断点中重跑 | 不支持 | 不支持（仅回放 DOM 录像） | **支持（真实 Playwright 浏览器）** |
| 确定性复现接口乱序/异步竞态 | 不支持 | 不支持 | **支持（Action-Network 网络屏障调度）** |
| 自动裁剪 30+ 步长路径为最小复现步骤 | 不支持 | 不支持 | **支持（三阶段依赖感知 `ddmin`）** |
| 100% 本地隐私脱敏与一致性假名替换 | 手动打码 | 常需上传云端 | **支持（本地 L1/L2/L3 三层脱敏）** |
| 一键生成独立 Playwright `.spec.ts` 测试 | 不支持 | 不支持 | **支持（零额外运行时依赖）** |
| 修复后多轮最坏时序回归压测 | 手动复测 | 不支持 | **支持（`rebug verify --runs N`）** |

### 核心特性

- **无侵入双端采集（扩展 + SDK）**：支持 Chrome/Edge（MV3）与 Firefox（MV2）跨浏览器扩展，内置分段环形缓冲与 Shadow DOM 异常元素点选器（Element Picker）；同时提供零依赖嵌入式前端 SDK（`@rebug/sdk`，gzip 后 < 25 KB）。
- **本地优先隐私脱敏**：密码框源头屏蔽、敏感请求头/Cookie 清洗，并对邮箱、手机号、身份证号、银行卡、JWT 等敏感字段在本地完成格式合法且全会话一致的假名替换，导出前可审计 Diff。
- **确定性重放与网络屏障**：自动保留两次输入之间的网络边界，通过统一事件屏障调度器（支持离线 Mock 与本地 Live-Proxy 双模式及防死锁保护），稳定复现旧请求覆盖新结果、连击乱序等偶发问题。
- **分层依赖感知自动约简（`ddmin`）**：支持检查点前缀裁剪、多 BrowserContext 并行因果绑定裁剪与网络偏序松弛，精准输出最小 `.min.rebug` 复现包及必要竞态边。
- **回归测试生成与修复验证**：自动反转缺陷断言并生成格式化 TypeScript `@playwright/test` 文件，支持修复后多轮压测，严格区分 `FIXED`、`STILL_FAILING` 与 `BROKEN_TEST`。
- **中英文双语桌面端 & Web 工作台**：基于 Tauri v2 构建跨平台轻量原生桌面端（Windows / macOS Universal / Linux）及 Web 工作台，提供交互式 SVG 竞态瀑布图、实时日志、约简收敛曲线与脱敏审计页。**自动根据系统语言默认显示中文或英文，并可在「设置」中随时自由切换。**

---

## 安装与部署

### 方式一：直接下载预编译安装包（推荐）

前往 **GitHub Releases** 页面下载最新版本：

| 平台 / 组件 | 产物文件 | 说明 |
| :--- | :--- | :--- |
| **Windows 桌面端** | `ReBug Studio_*_x64-setup.exe` / `.msi` | 需本机已安装 Node.js 20+ 及 Edge/Chrome（或 Playwright Chromium） |
| **macOS 桌面端（Apple Silicon & Intel）** | `ReBug Studio_*_universal.dmg` | 通用二进制（`arm64` + `x86_64`），需 Node.js 20+ |
| **Linux 桌面端** | `ReBug Studio_*_amd64.deb` / `.AppImage` | 需 Node.js 20+（`.deb` 需 WebKitGTK 4.1） |
| **Chrome / Edge 扩展** | `rebugextension-*-chrome.zip` | 解压后在 `chrome://extensions` 开启开发者模式并加载已解压扩展 |
| **Firefox 扩展** | `rebugextension-*-firefox.zip` | 在 `about:debugging` 中作为临时附加组件加载 `manifest.json` |
| **CLI 与各子包离线归档** | `rebug-*-*.tgz` | 附带 `SHA256SUMS` 完整性校验文件 |

安装启动 **ReBug Studio** 后，直接将 `.rebug` 文件拖入窗口（或双击 `.rebug` 文件关联打开）即可开始分析与复现。

### 方式二：从源码快速体验（CLI、Web 工作台与内置演示靶场）

**环境要求**：Node.js 24（或 20+）、pnpm 11.7.0。（仅构建 Tauri 桌面端时需要 Rust 工具链。）

```sh
git clone https://github.com/congcn666-ux/ReBug.git
cd ReBug
pnpm install --frozen-lockfile
pnpm exec turbo run build --filter=@rebug/cli...
pnpm --filter @rebug/engine exec playwright install chromium
```

在终端 1 启动内置 **BugBench** 缺陷靶场服务：

```sh
pnpm demo
```

在终端 2 体验检查、确定性重放、修复验证、测试生成与 Web 工作台：

```sh
# 1. 查看复现包摘要、竞态关系与脱敏报告
node packages/cli/dist/cli.mjs inspect examples/bugbench/fixtures/bb01.rebug

# 2. 离线 Mock 模式确定性重放（预期输出 REPRODUCED）
node packages/cli/dist/cli.mjs replay examples/bugbench/fixtures/bb01.rebug --mode mock

# 3. 对修复版本执行 5 轮回归验证（预期输出 FIXED）
node packages/cli/dist/cli.mjs verify examples/bugbench/fixtures/bb01.rebug --target "http://127.0.0.1:4174?mode=fixed" --runs 5

# 4. 生成独立的 Playwright 回归测试文件
node packages/cli/dist/cli.mjs generate examples/bugbench/fixtures/bb01.rebug -o bb01.spec.ts

# 5. 启动本地 Web 工作台（在浏览器打开终端打印的一次性链接）
node packages/cli/dist/cli.mjs studio examples/bugbench/fixtures/bb01.rebug --web --no-open
```

### 方式三：本地构建桌面客户端与浏览器扩展

先按 [参与贡献与平台依赖](CONTRIBUTING.md#development) 准备对应系统构建工具，然后执行：

```sh
# 全量构建（包含 Tauri v2 桌面端安装包）
pnpm build

# 构建浏览器扩展（Chrome/Edge MV3 与 Firefox MV2）
pnpm --filter @rebug/extension build
pnpm --filter @rebug/extension build:firefox
```

#### 用扩展录制与检查问题

下载并解压适用于浏览器的 [v1.2.0 扩展](https://github.com/congcn666-ux/ReBug/releases/tag/v1.2.0)，也可以使用上面构建的版本。

1. 在 Chrome 或 Edge 中加载解压目录或 `packages/extension/.output/chrome-mv3`。Firefox 可临时加载解压目录里的 `manifest.json` 或 `packages/extension/.output/firefox-mv2/manifest.json`。安装后刷新待测网页。
2. 在同一标签页复现问题。默认保留最近 60 秒，调整时长时仍在窗口内的事件会保留。单页应用内的路由切换会连续记录，整页加载会开始新录制。请在刷新或关闭标签页前导出。数据仅存在内存中，浏览器停止扩展后台进程也可能导致录制丢失。
3. 如果页面显示异常却没有抛错，在录制中选择**点选异常元素**。点击目标，或用 **Tab** 聚焦后按 **Enter**，再确认匹配规则。按 **Esc** 取消。检查前可以**暂停录制**，暂停时会丢弃尚未完成的请求。
4. 可填写问题标题，再点击**预览脱敏结果**。预览随录制内容和设置变化而失效。脱敏例外键可能保留敏感原值。错误截图在本地采集，默认不随包导出。勾选附带截图后，**图片内容未经脱敏**，分享前请自行检查整个包。
5. 选择**导出 .rebug 包**并在 Studio 中打开。切换标签页会重置标题、脱敏例外键和预览。点击**清空**后需要再次确认才会移除当前录制。

### 方式四：在自有 Web 应用中嵌入采集 SDK

```ts
import { initReBug, captureBugReport } from '@rebug/sdk';

initReBug({
  windowMs: 60_000,
  locale: 'auto', // 'auto'（跟随浏览器语言）、'en' 或 'zh-CN'
  showWidget: true,
});

// 也可在业务代码中按需触发导出：
// const { bytes, report } = await captureBugReport({ title: 'checkout-race' });
```

---

## 在 Studio 中调试复现包

- 将多个 `.rebug` 文件一起拖入 Web 工作台。遇到损坏的文件时，工作台会列出文件名和原因，继续导入其余文件，并打开最后一个成功导入的包。
- 按 **Ctrl+K**（macOS 使用 **⌘K**）搜索复现包名称或站点，可以同时按验证状态筛选。按 **Enter** 打开首个匹配项，按 **Esc** 清空筛选。
- 在**竞态瀑布图**里输入 `GET 苹果 200`，即可查找包含“苹果”且状态码为 200 的 GET 请求。搜索范围包括网址、请求方法、状态码和请求 ID。多个结果之间可用 **Enter** 和 **Shift+Enter** 前后跳转，按 **Ctrl+Enter** 或 **⌘Enter** 打开详情。其他请求和竞态连线仍保留在图中。
- 运行期间可以切换复现包，返回原包的控制台查看进度或取消。当前窗口保留运行中的任务及最近 8 份完成记录，刷新页面会清空这个视图。
- 事件流中断后会自动重连。如果仍未恢复，先点**重新连接**确认原任务状态，避免重复启动。即使部分日志缺失，工作台仍可读取已保存的最终结果。

## 中英文语言与设置

ReBug Studio、浏览器扩展和嵌入式 SDK 均内置**简体中文**与**英文**双语界面：

- **自动识别系统语言**：系统/浏览器为中文环境（`zh*`）时默认展示简体中文，其余环境默认展示英文。
- 在 Studio 右上角打开**设置**，或使用扩展顶栏的语言菜单，随时切换**跟随系统**、**English** 和**简体中文**。
- 选择**设置 → 界面外观 → 跟随系统**，即可随系统切换深浅色。点击顶栏明暗按钮会改用固定主题。浏览器禁用本地存储时，偏好仅在刷新前有效。

---

## 系统架构

```mermaid
flowchart LR
  E[浏览器扩展 / SDK] --> C[环形缓冲采集]
  C --> P[本地 L1/L2/L3 隐私脱敏]
  P --> B[.rebug 复现包]
  B --> R[Playwright 重放 + 网络屏障]
  R --> M[三阶段 ddmin 自动约简]
  M --> G[独立 Playwright .spec.ts]
  R --> V[多轮修复验证]
  UI[Tauri 桌面端 / Web 工作台] --> H[本地 Hono + WS 引擎]
  H --> R
  CLI[ReBug CLI] --> R
```

### 仓库模块说明

| 目录 | 职责 |
| :--- | :--- |
| `packages/protocol` | `.rebug` ZIP 编解码器、Zod 协议校验、大正文去重与因果依赖图构建 |
| `packages/privacy` | 本地三层敏感信息扫描与全会话一致性假名替换 |
| `packages/capture-core` | 全局逻辑时钟、无侵入 `fetch`/`XHR`/路由 Hook、多策略定位器与分段环形缓冲 |
| `packages/extension` | WXT 跨浏览器扩展（Chrome/Edge MV3 & Firefox MV2）与异常元素点选器 |
| `packages/sdk` | 零依赖嵌入式采集浮窗与编程式导出 API |
| `packages/engine` | 语义动作归一化、FIFO 请求匹配、网络屏障调度、三态 Oracle、约简器、验证器与插件宿主 |
| `packages/codegen` | 测试中间表示（IR）与独立 Playwright `.spec.ts` 生成器 |
| `packages/server` | 仅绑定 `127.0.0.1` 的 Hono + WebSocket 本地引擎服务与原子文件系统工作区 |
| `packages/cli` | `rebug` 命令行工具（`inspect` / `replay` / `minimize` / `generate` / `verify` / `studio` / `init`） |
| `apps/studio-ui` | React 19 + Tailwind + SVG 竞态瀑布图前端工作台（支持中英文切换） |
| `apps/studio-desktop` | Tauri v2 原生桌面壳层（支持 `.rebug` 文件关联、原生对话框与子进程自动清理） |
| `examples/bugbench` | 6 大典型 Web 缺陷靶场（搜索竞态、切换串台、深层表单崩溃、脏缓存崩溃、隐私校验、连击错乱） |

---

## 质量评测与安全边界

- **评测指标**：在 [BugBench 基准测试](scripts/benchmark/README.md) 中，6 大场景在 Mock 与 Live-Proxy 双模式下各复现 20/20 次（总计 240/240）；BB-03 在含检查点时由 35 步约简至 4 步（无检查点 5 步）；12 组生成测试均在缺陷版精准报错、修复版全部通过；本地隐私脱敏零明文泄露。
- **安全机制**：本地引擎仅监听 `127.0.0.1`，强制校验 32 字节一次性 Bearer Token 与来源 Origin。分享录制包或运行他人提供的 `.rebug` 文件前，请先阅读 [安全说明](SECURITY.md)。

---

## 许可证

本项目采用 **[MIT + NO CLAUDE License (MITNC-1.0)](LICENSE)**（`SPDX-License-Identifier: LicenseRef-MITNC-1.0`）源码可用许可协议：向除 Anthropic, PBC 及其关联实体、爬虫与模型训练管线之外的所有个人和组织授予完整的 MIT 风格免费使用、修改、分发与商用权限。详见 [LICENSE](LICENSE)。
