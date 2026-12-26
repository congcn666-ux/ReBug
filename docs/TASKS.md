# ReBug v1.0 顺序化开发任务清单（TASKS）

> **使用说明**：本项目采用**多 Agent 单主线接力开发**模式。请严格按照任务编号 `T01 → T38` 顺序执行，每次只专注当前 `HANDOFF.md` 指定的任务。每完成 1 个任务（或 1 个独立可编译子单元）必须按根目录 [AGENTS.md](../AGENTS.md) 规范执行验证、勾选状态、更新 [HANDOFF.md](../HANDOFF.md) 并立刻 `git commit && git push`。

## 总进度总览

- **Track 1（底座、隐私、双端采集与靶场）**：`T01 ~ T13`（13 / 13）✅
- **Track 2（确定性重放引擎、网络屏障与基础 CLI）**：`T14 ~ T20`（7 / 7）✅
- **Track 3（分层 Delta Debugging、代码生成、修复验证与插件）**：`T21 ~ T28`（8 / 8） ✅
- **Track 4（Hono 服务、Studio UI、Tauri v2 桌面端与开源发布）**：`T29 ~ T38`（10 / 10）✅
- **总进度**：`38 / 38`

---

## Track 1：基础设施、协议层、隐私引擎、双端采集与靶场

### - [x] T01：初始化 Monorepo 工程骨架与统一工具链
- **目标目录**：仓库根目录（`package.json`, `pnpm-workspace.yaml`, `turbo.json`, `tsconfig.base.json`, `vitest.config.ts`, `LICENSE`, `.prettierrc`）
- **实现要求**：
  1. 配置 `pnpm-workspace.yaml` 包含 `packages/*`、`apps/*`、`examples/*`。
  2. 配置 `turbo.json` 定义 `build`、`typecheck`、`test`、`lint`、`dev` 任务依赖图。
  3. 配置 `tsconfig.base.json`（TypeScript 5.x 严格模式、ESM `NodeNext`/`Bundler` 兼容策略、declaration 输出）。
  4. 配置根目录 `package.json` 公共脚本（`pnpm build`、`pnpm typecheck`、`pnpm test`、`pnpm format`）与核心开发依赖（`typescript`、`turbo`、`vitest`、`tsdown`、`prettier`）。
  5. 添加 MIT `LICENSE` 文件。
- **验收标准**：
  - 执行 `pnpm install` 无报错；
  - 执行 `pnpm typecheck` 与 `pnpm test --passWithNoTests` 正常退出（exit code 0）。

### - [x] T02：`@rebug/protocol` 核心数据模型与 Zod 运行时校验
- **目标目录**：`packages/protocol/`
- **实现要求**：
  1. 按 [02-技术选型与系统架构.md](./02-技术选型与系统架构.md) 第 4 节定义全部核心接口与对应 Zod Schema：`TimedRecord`、`LocatorBundle`、`ActionEvent`、`NetworkRecord`、`DiagnosticEvent`、`CausalGraph`、`EnvironmentSnapshot`、`BugOracle`（5 类联合类型）、`PrivacyReport`、`BundleManifest`、`WorkspaceIndex`。
  2. 定义协议版本常量 `REBUG_SCHEMA_VERSION = '1.0.0'` 及版本兼容性校验函数。
  3. 配置 `tsdown` 打包产出 ESM 与 `.d.ts` 类型声明。
- **验收标准**：
  - `pnpm --filter @rebug/protocol typecheck` 与 `build` 通过；
  - Vitest 单元测试覆盖合法样本解析与非法字段拦截（至少 15 条断言全部通过）。

### - [x] T03：`@rebug/protocol` `.rebug` ZIP 编解码器与 Blob 去重存储
- **目标目录**：`packages/protocol/src/archive/`
- **实现要求**：
  1. 基于纯 JS 的 `fflate` 实现 `packRebugBundle(bundle): Promise<Uint8Array>` 与 `unpackRebugBundle(bytes): Promise<RebugBundle>`。
  2. 严格遵循 `.rebug` 归档结构（`manifest.json`、`snapshot.json`、`checkpoints.jsonl`、`actions.jsonl`、`network.jsonl`、`diagnostics.jsonl`、`causal-graph.json`、`oracle.json`、`privacy-report.json`、`blobs/`、`screenshots/`）。
  3. 实现大正文外置去重逻辑：请求/响应体超过 `16KB` 自动计算 SHA-256 写入 `blobs/sha256-<hash>` 并在记录中以 `blob:sha256-<hash>` 引用；解包时提供透明还原选项 `hydrateBlobs`。
  4. 实现轻量摘要读取函数 `inspectRebugBundle(bytes)`（仅解析 manifest/oracle/privacy/causal 统计，不加载大 blobs）。
- **验收标准**：
  - 单元测试验证完整 bundle（含 >20KB 重复响应体与模拟 PNG 截图）经 `pack -> unpack` 往返深度相等，且重复大响应体在 ZIP `blobs/` 内仅存 1 份；
  - 损坏 ZIP 或缺少 `manifest.json` 时抛出清晰结构化错误。

### - [x] T04：`@rebug/protocol` 因果依赖图构建器（`CausalGraphBuilder`）
- **目标目录**：`packages/protocol/src/causal/`
- **实现要求**：
  1. 实现 `buildCausalGraph(actions, network): CausalGraph`。
  2. **Action → Request 触发绑定**：为每个请求匹配 `startSeq` 前最近（默认 $\Delta t \le 1500\text{ms}$）的非滚动交互动作。
  3. **Request ↔ Request 并发偏序与竞态检测**：检测在途重叠请求对 $(R_i, R_j)$，当后发请求先完成（$R_i.\text{startSeq} < R_j.\text{startSeq}$ 且 $R_j.\text{endSeq} < R_i.\text{endSeq}$）时准确标记 `isInversion: true` 及 `overlapMs`。
  4. **Request → Action 交互屏障**：识别在某请求完成之后紧邻发生的用户后续交互并建立 `responseBeforeAction` 边。
- **验收标准**：
  - 单元测试覆盖：普通串行请求、并发正常顺序、典型搜索竞态倒置（A 先发后返，B 后发先返）、3 请求链式交错、以及跨 1500ms 轮询请求不误绑的场景，全部通过。

### - [x] T05：`@rebug/privacy` 本地三层隐私扫描与一致性假名替换引擎
- **目标目录**：`packages/privacy/`
- **实现要求**：
  1. 实现 `PrivacySanitizer` 与单次会话内存映射表 `PseudonymTable`（绝不持久化原值）。
  2. **L2 协议清洗**：清洗 `Authorization`、`Cookie`、`Set-Cookie`、`X-Api-Key`、`X-Auth-Token` 及 Storage 敏感键。
  3. **L3 递归扫描**：对 URL Query、JSON 请求/响应体、Action 输入值、Storage、Diagnostics 递归扫描敏感键名与值正则（中国手机号、带 GB 11643 校验码验证的 18 位身份证、带 Luhn 校验的银行卡、邮箱、JWT 三段式）。
  4. **一致性假名替换**：同一原值在整次会话的所有位置映射为同一个格式合法的假名（如 `13800000001`、`user_001@rebug.invalid`、合法校验码虚拟身份证号）。
  5. 支持白名单键（`whitelistKeys`）、自定义键名模式与自定义值正则，输出不含任何明文的 `PrivacyReport` 及仅用于导出前本机预览的 `SanitizePreviewDiff`。
- **验收标准**：
  - 单元测试构造含 20+ 种混合 PII 的完整 `RebugBundle`，验证脱敏后序列化全文 **0 明文残留**；
  - 验证同一手机号在输入框、Query、响应 JSON 中替换结果完全一致且通过手机号正则校验；
  - 验证普通商品编号（非 Luhn/非校验码）不会被误杀。

### - [x] T06：`@rebug/capture-core` 全局逻辑时钟与多策略元素定位器
- **目标目录**：`packages/capture-core/src/locator/` & `clock.ts`
- **实现要求**：
  1. 实现全局单调逻辑时钟 `LogicalClock`（`nextSeq()` + `perfNow()` + `wallTime()`）。
  2. 实现可交互祖先归一化（如点击按钮内 `<span>`/`<svg>` 归属至外层 `<button>`/`<a>`/`[role="button"]`）。
  3. 实现 `extractLocatorBundle(el: Element): LocatorBundle`，严格按 6 级策略提取：`testId`、`role + accessibleName`、`label/placeholder`、精简文本、过滤动态随机特征后的稳定 `id`、语义短路径 CSS（过滤 Tailwind 原子类与 CSS-in-JS 哈希类）、兜底 XPath 与 `boundingBox`。
- **验收标准**：
  - 使用 Vitest + `jsdom` 测试至少 12 种典型 DOM 结构（带 `data-testid`、ARIA 按钮、`<label for>`、动态 ID `rc_select_12`/`css-9a8f1c`、嵌套图标按钮、无属性列表项），定位器提取结果全部符合预期。

### - [x] T07：`@rebug/capture-core` Main-World 网络拦截与错误/路由采集
- **目标目录**：`packages/capture-core/src/hooks/`
- **实现要求**：
  1. 实现 `installFetchHook` 与 `installXhrHook`：记录请求/响应头与正文、`startSeq`/`endSeq`、`startPerfTime`/`endPerfTime`；Fetch 必须使用 `response.clone()` 读取正文绝不消耗业务流；仅读取 JSON/Text/XML/Form 正文并限制单条上限 256KB（超限标记 `truncated: true`）；正确捕获 `AbortError` 与网络故障。
  2. 实现 `installDiagnosticsHook`：捕获 `window.onerror`、`unhandledrejection`、`console.error`/`console.warn`。
  3. 实现 `installNavigationHook`：包装 `history.pushState` / `replaceState` 并监听 `popstate` / `hashchange` 产出 `navigate` 事件。
  4. 所有 Hook 均提供干净的 `uninstall()` 卸载还原函数，且自带可重入保护（避免重复打补丁）。
- **验收标准**：
  - 单元测试验证业务代码调用 `fetch().then(r => r.json())` 和 `XHR` 时返回值丝毫不受影响；
  - 验证并发两个 mock fetch 后发先至时，记录的 `startSeq`/`endSeq` 准确反映倒置关系；
  - 验证卸载后原生 API 恢复原引用。

### - [x] T08：`@rebug/capture-core` 分段 Epoch 环形缓冲、Checkpoint 与 CaptureSession
- **目标目录**：`packages/capture-core/src/buffer/` & `session.ts`
- **实现要求**：
  1. 实现 `EpochRingBuffer`：按时间片（默认 15s）或路由切换切分 Epoch，滚动保留最近窗口（默认 60s / 800 条事件 / 30MB 正文预算），淘汰旧 Epoch 时自动推进有效起始 `Checkpoint`，并保留跨窗口在途请求直至完成或超时（30s）。
  2. 实现 DOM 交互监听器（捕获阶段 `capture: true`，记录 `click`/`dblclick`/`input`/`change`/`keydown`/`submit`/`select`/`scroll` 节流），并对 `<input type="password">` 与 `[data-rebug-mask]` 执行 L1 源头屏蔽。
  3. 组装 `CaptureSession` 统一入口：支持 `start()` / `pause()` / `resume()` / `exportBundle(options)`（自动调用 `buildCausalGraph` + `PrivacySanitizer` + `packRebugBundle`）。
- **验收标准**：
  - 单元测试模拟 120s 事件流写入 60s 缓冲，验证早期 Epoch 正常淘汰、剩余 Checkpoint 自洽、跨窗口在途请求未丢失、密码输入框原始字符从未进入缓冲内存。

### - [x] T09：`examples/bugbench` 靶场底座与竞态场景 BB-01 / BB-02
- **目标目录**：`examples/bugbench/`
- **实现要求**：
  1. 搭建 React 19 + Vite + Tailwind 前端与 Hono 延迟可控后端（支持单一 `dev` 命令联动启动，零外部数据库）。
  2. 提供顶部全局导航与 `?mode=buggy | fixed` 切换开关（带显式状态徽标）。
  3. 实现 **BB-01（搜索联想异步竞态覆盖）**：`/api/search?q=苹果` 固定延迟 800ms，`/api/search?q=苹果手机` 固定延迟 100ms；`buggy` 态未取消旧请求导致旧结果覆盖新结果；`fixed` 态使用 `AbortController` 正确取消旧请求。
  4. 实现 **BB-02（详情页快速切换数据串台）**：商品 A 详情接口慢返回（700ms），商品 B 快返回（100ms）；`buggy` 态从 A 切到 B 后页面被 A 详情覆盖；`fixed` 态用请求序号/Abort 修复。
- **验收标准**：
  - 启动 BugBench 后，手工或脚本验证 BB-01 与 BB-02 在 `buggy` 态稳定出现数据覆盖、`fixed` 态表现完全正确；
  - `pnpm --filter bugbench typecheck` 和 `build` 通过。

### - [x] T10：`examples/bugbench` 补全场景 BB-03 / BB-04 / BB-05 / BB-06
- **目标目录**：`examples/bugbench/`
- **实现要求**：
  1. **BB-03（多步表单深层长路径崩溃）**：包含多 Tab 浏览、筛选、排序与表单配置，允许用户做 30+ 步噪音操作，仅当选中特定 3 项配置并点击结算时在 `buggy` 态抛出 `TypeError: Cannot read properties of undefined (reading 'discount')`；`fixed` 态补齐空值保护。
  2. **BB-04（本地脏缓存白屏崩溃）**：提供一键写入旧版 `localStorage` 购物车数据按钮；`buggy` 态进入结算页直接因读取缺失字段崩溃；`fixed` 态实现 Schema 兼容迁移。
  3. **BB-05（含隐私数据的订单校验异常）**：表单含手机号、身份证号、邮箱、密码，前端严格校验手机号/身份证格式，后端返回与输入手机号强关联的字段，在特定折扣边界触发逻辑异常（`buggy` 态显示错误总价、`fixed` 态计算正确）。
  4. **BB-06（高频连击提交状态错乱）**：提交按钮未加防重锁，`buggy` 态连续双击发起两个乱序返回请求导致余额/库存展示错乱；`fixed` 态增加提交锁与幂等处理。
- **验收标准**：
  - 6 个场景均具备清晰 `data-testid` 与语义无障碍标签（同时保留部分无 `data-testid` 元素用于验证多策略降级定位）；
  - 全部 6 个场景在 `buggy` 态与 `fixed` 态切换验证通过。

### - [x] T11：`@rebug/extension` WXT 跨浏览器扩展骨架与三层采集通信
- **目标目录**：`packages/extension/`
- **实现要求**：
  1. 使用 **WXT + React 19 + Tailwind CSS** 初始化扩展工程，配置 Chrome/Edge 与 Firefox MV3 构建目标。
  2. 实现 `entrypoints/main-hook.content.ts`（`world: 'MAIN'`, `runAt: 'document_start'`）：安装网络、异常与路由 Hook，通过带随机 session nonce 的 `window.postMessage` 向隔离层派发事件。
  3. 实现 `entrypoints/bridge.content.ts`（`world: 'ISOLATED'`, `runAt: 'document_start'`）：校验 nonce、采集 DOM 交互与多策略 Locator，经 `chrome.runtime.Port` 长连接实时推送到 Background。
  4. 实现 `entrypoints/background.ts`：按 Tab 维护 `EpochRingBuffer`，通过 `chrome.cookies.getAll` 补全 HttpOnly Cookie，异常触发时通过 `chrome.tabs.captureVisibleTab` 截屏并点亮扩展角标（Badge）。
- **验收标准**：
  - `pnpm --filter @rebug/extension build` 与 `build:firefox` 均零报错产出 `.output/`；
  - 单元测试/集成测试验证三层消息协议与 Tab 缓冲管理逻辑。

### - [x] T12：`@rebug/extension` 异常元素点选器（Element Picker）与 Popup/SidePanel 导出界面
- **目标目录**：`packages/extension/`
- **实现要求**：
  1. 在隔离 Content Script 中用 Shadow DOM 实现无样式污染的 **Element Picker**：开启后鼠标悬停高亮 DOM 边界框与标签名，点击选中后弹出轻量浮层选择断言类型（`contains-text` / `equals-text` / `exists` / `attribute-equals`）并自动填充当前文本特征写入 `dom-state` Oracle。
  2. 实现 React 19 + Tailwind 的 Popup 与 SidePanel UI：录制启停开关、缓冲窗口配置（30s~300s）、实时事件/异常计数、一键启动 Element Picker、**导出前本地脱敏审计预览（展示命中类别/条数/样本 Diff 及白名单快捷开关）**，以及一键下载 `.rebug` 文件。
- **验收标准**：
  - 扩展构建通过且无 TypeScript 错误；
  - 加载至本地 Chrome 打开 BugBench BB-01/BB-03/BB-05，能完成“自动异常捕获导出”与“Element Picker 标注异常导出”，产出合法 `.rebug` ZIP 包。

### - [x] T13：`@rebug/sdk` 零依赖嵌入式前端采集包
- **目标目录**：`packages/sdk/`
- **实现要求**：
  1. 封装 `initReBug(config)` / `captureBugReport()` / `destroyReBug()` 公共 API，直接复用 `@rebug/capture-core`、`@rebug/privacy` 与 `@rebug/protocol`。
  2. 内置可配置关闭的 Shadow DOM 悬浮“Report Bug”按钮，点击后弹出简洁的异常标注（支持 Element Picker）+ 脱敏预览 + 本地下载 `.rebug`（或调用宿主自定义 `onExport(blob, summary)` 回调）。
  3. 使用 `tsdown` 打包输出 ESM 与 IIFE/UMD 产物。
- **验收标准**：
  - 构建产物无任何外部运行时依赖，gzip 后核心体积 **< 25KB**；
  - 集成测试验证在 BugBench 页面通过 `<script>` 或 ESM 引入均可正常录制、本地脱敏并导出合法 `.rebug` 文件。

---

## Track 2：确定性重放引擎、网络屏障调度、Oracle 与基础 CLI

### - [x] T14：`@rebug/engine` 语义动作聚合器（Action Normalizer）
- **目标目录**：`packages/engine/src/normalizer/`
- **实现要求**：
  1. 实现 `normalizeActions(actions, network): NormalizedAction[]`。
  2. 同一元素上连续的 `input`/`change` 事件合并为单条原子 `fill`；**核心规则**：若两次输入之间存在 `startSeq` 落于其中的网络请求，必须以该请求为界拆分为两条独立 `fill`，保留触发搜索竞态的中间态！
  3. 合并连续 `scroll` 为最终位置；识别并标记无副作用的纯空白点击为 `lowPriority: true`。
- **验收标准**：
  - 单元测试覆盖“连续打字无请求合并为 1 条 `fill`”、“打字中间防抖发出 Req1 再继续打字发 Req2 正确拆分为 2 条 `fill`”、“滚动节流合并”，全部通过。

### - [x] T15：`@rebug/engine` 智能请求匹配器（Request Matcher）
- **目标目录**：`packages/engine/src/network/matcher.ts`
- **实现要求**：
  1. 实现 `RequestMatcher`，支持对录制请求建立多级索引签名。
  2. URL 归一化：忽略协议与 Origin，过滤默认动态参数（`_t`、`timestamp`、`nonce`、`traceId`、`requestId`）及用户自定义忽略参数，Query 按键字典序归一化。
  3. JSON Body 规范化键序并剔除动态字段后计算结构哈希；支持精确匹配（Method + Path + Query + BodyHash）失败时自动降级至（Method + Path + Query）。
  4. 相同签名的多次请求采用 FIFO 队列顺序消费，并支持查询未消费请求集合。
- **验收标准**：
  - 单元测试覆盖参数乱序、动态时间戳变化、相同接口连续调用 3 次 FIFO 顺序消费、POST JSON 键序不同但语义一致等 10+ 场景，全部通过。

### - [x] T16：`@rebug/engine` 统一事件屏障调度器（Action-Network Barrier Coordinator）
- **目标目录**：`packages/engine/src/network/barrier.ts`
- **实现要求**：
  1. 实现 `BarrierCoordinator`，管理所有在途请求的 `Deferred` Gate、Action 发起通知（`waitForTriggeredRequestsInFlight(actionId)`）以及 `CausalGraph` 中的 `responseOrderEdges` 与 `responseBeforeAction`。
  2. 支持双模式：
     - **Mock 模式**：Gate 放行后直接返回录制响应（`status/headers/body`）；
     - **Live-Proxy 模式**：拦截后立即调用上游 `fetchRealResponse()` 暂存真实响应，待 Gate 放行后再交付浏览器。
  3. 实现 **Deadlock Guard（防死锁超时保护）**：当依赖前置请求被 `abort`、未包含在当前约简候选集中或等待超过自适应超时上限时，自动解除下游屏障并记录结构化告警。
- **验收标准**：
  - 单元测试模拟并发两请求（Req1 早发晚放，Req2 晚发早放），验证无论底层真实响应谁先到达，经 Barrier 调度后 100% 严格按 `Req2 -> Req1` 顺序交付；
  - 验证当 Req2 被 abort 或永不发出时，Req1 在超时/取消瞬间自动释放且不挂死。

### - [x] T17：`@rebug/engine` Playwright 沙箱初始化与多策略降级执行器
- **目标目录**：`packages/engine/src/replay/`
- **实现要求**：
  1. 实现浏览器启动器：优先支持 Playwright Chromium，并提供 `channel: 'chrome' | 'msedge'` 自动探测回退以降低本地用户门槛。
  2. 实现沙箱环境还原：注入 `viewport`、`userAgent`、`locale`、`timezoneId`、`cookies`；经 `context.addInitScript` 写入 `localStorage` / `sessionStorage` 及可选确定性 `Date.now` / `Math.random`。
  3. 实现 `--target <baseUrl>` 透明 Origin 重写（同步处理导航 URL、Cookie Domain 与 `page.route` 拦截模式）。
  4. 实现多策略降级定位执行器（`testId` → `role+name` → `label/placeholder` → `id` → `css` → `xpath`），每级短超时快速探测，记录本次实际命中的策略供 Codegen 复用。
- **验收标准**：
  - 集成测试验证 `localStorage` 脏数据准确注入（BugBench BB-04 复现）、`--target` 域名重写生效、且缺失 `data-testid` 的元素能自动降级至 `role`/`css` 成功点击。

### - [x] T18：`@rebug/engine` 五类 Bug Oracle 与三态判定器
- **目标目录**：`packages/engine/src/oracle/`
- **实现要求**：
  1. 实现 `OracleEvaluator`，完整支持 5 类判定器：`js-error`（消息去噪 + 调用栈顶部 3 帧去构建 chunk hash 指纹匹配）、`console-error`、`http-error`、`dom-state`（多策略定位 + 文本/属性/存在性断言）、`custom-script`（沙箱安全执行用户断言）。
  2. 统一输出三态结果：`REPRODUCED`、`NOT_REPRODUCED`、`INVALID`（清晰区分“流程未跑完因定位超时中断”与“正常跑完未复现”）。
  3. 集成失败瞬间截图与 Playwright Trace（`trace.zip`）产物保存。
- **验收标准**：
  - 单元测试覆盖 5 类 Oracle 的命中、未命中与构建 hash 变化后的堆栈指纹稳定性；
  - 验证中途定位元素失败时严格返回 `INVALID` 而非 `NOT_REPRODUCED`。

### - [x] T19：`@rebug/engine` `Replayer` 全链路整合与 BugBench 6 场景 E2E 验收
- **目标目录**：`packages/engine/src/replay/replayer.ts` & `packages/engine/tests/e2e/`
- **实现要求**：
  1. 封装顶层 `Replayer` 类：串联解包 → Normalizer → 沙箱还原 → `BarrierCoordinator` → 多策略动作执行 → `OracleEvaluator` → 实时事件流回调（供 CLI/WebSocket 消费）。
  2. 准备 BugBench 全部 6 个场景（BB-01 ~ BB-06）的标准 `.rebug` 测试固件（fixtures），编写 Playwright E2E 回归测试集。
- **验收标准**：
  - 在 BugBench `buggy` 态下，6 个场景在 Mock 模式下连续 5 次复现率达到 **100%**；
  - BB-01 与 BB-02 在 Live-Proxy 模式下同样稳定复现。

### - [x] T20：`@rebug/cli` 基础框架与 `inspect` / `replay` / `init` 命令
- **目标目录**：`packages/cli/`
- **实现要求**：
  1. 基于 `Commander.js` + `@clack/prompts` 搭建 CLI，支持全局 `--json` 机器可读输出模式与精美彩色终端日志。
  2. 实现 `rebug inspect <file.rebug>`：打印包摘要、环境信息、操作/请求统计、检测到的竞态倒置边与脱敏报告。
  3. 实现 `rebug replay <file.rebug>`：支持 `--target`、`--mode mock|live`、`--headed`、`--slow-mo`、`--trace`、`--screenshot`。
  4. 实现 `rebug init`：交互式生成项目根目录 `rebug.config.ts` 模板。
- **验收标准**：
  - 执行 `pnpm --filter @rebug/cli build` 后，通过 CLI 实测 `inspect` 与 `replay` 跑通 BugBench 固件，且 `--json` 输出为合法 JSON。

---

## Track 3：分层 Delta Debugging 约简、代码生成、修复验证与插件机制

### - [x] T21：`@rebug/engine` 多 `BrowserContext` 并行探测池（`PlaywrightWorkerPool`）
- **目标目录**：`packages/engine/src/minimizer/pool.ts`
- **实现要求**：
  1. 复用单个 Chromium 浏览器进程，按 `concurrency`（默认 4）动态维护隔离的 `BrowserContext` Worker。
  2. 实现 `runFirstHit(candidates, evaluate, targetStatus)`：并行调度同层候选集，一旦任一候选命中 `REPRODUCED`，立即通过 `AbortController` 取消同批在途探测任务（Early Cancellation）。
  3. 实现子序列哈希记忆化缓存（`Map<string, OracleStatus>`）与时间/探测次数预算控制器（`maxTimeMs`、`maxProbes`）。
- **验收标准**：
  - 单元测试验证并发度上限严格受控、早停取消立即生效、重复候选 100% 命中缓存不再启动 Context、预算到达后安全中止并返回已找到的最优解。

### - [x] T22：`@rebug/engine` 分层依赖感知约简器 Stage 1（Checkpoint 裁剪）与 Stage 2（因果绑定 `ddmin`）
- **目标目录**：`packages/engine/src/minimizer/`
- **实现要求**：
  1. **Stage 1（Checkpoint 前缀裁剪）**：倒序尝试以 `checkpoints.jsonl` 中各检查点为新起始快照运行后续动作，优先裁剪早期路由与历史操作。
  2. **Stage 2（因果绑定操作级 `ddmin`）**：将每个语义动作与 `actionTriggers` 中关联的网络请求捆绑，裁剪动作时自动过滤孤立请求与悬空偏序边；探测时将元素定位超时压低至 1500ms 快速剪枝 `INVALID`。
  3. 实时触发进度回调 `onProgress({ stage, round, currentCount, bestCount, probesUsed, elapsedMs })`。
- **验收标准**：
  - 在 BB-03（35+ 步长路径崩溃固件）上运行 Stage 1 + Stage 2，稳定将操作序列约简至 **≤ 4 步**，且约简后序列经完整重放 100% 复现目标 `TypeError`。
  - 实测含结算页检查点时 35 → 4 步，导出包连续复现 3/3。无检查点时另需打开结算页，保留 35 → 5 步对照用例。

### - [x] T23：`@rebug/engine` 约简器 Stage 3（网络偏序松弛）与 `.min.rebug` 导出
- **目标目录**：`packages/engine/src/minimizer/relax.ts` & `minimizer.ts`
- **实现要求**：
  1. **Stage 3（Edge Relaxation）**：在最小操作集上，依次临时移除每条 `responseOrderEdges` 边并重新运行重放：若移除后仍 `REPRODUCED` 则剔除该边；若移除后变为 `NOT_REPRODUCED` 则将该边标记为 `required: true`。
  2. 封装顶层 `Minimizer` 类，自动重新打包输出精简版 `.min.rebug`（保留原脱敏报告、截图、必要请求与精简 `CausalGraph`，在 `manifest.json` 中记录约简前后统计元数据）。
- **验收标准**：
  - 在 BB-01（搜索竞态含多条无关并发请求固件）上运行完整 `Minimizer`，最终精简至 2 步搜索输入，且准确仅保留“苹果手机先于苹果返回”这一条 `required: true` 边；
  - 产出的 `.min.rebug` 可被 `Replayer` 独立稳定复现。

### - [x] T24：`@rebug/codegen` Test IR 与零依赖 Network Barrier Helper 模板
- **目标目录**：`packages/codegen/src/ir/` & `templates/`
- **实现要求**：
  1. 设计结构化 `PlaywrightTestIR`（含测试标题、起始 URL、Storage/Cookie 初始化脚本、网络拦截路由与屏障编排节点、语义动作节点、回归断言节点）。
  2. 实现 `LocatorBundle` 到 Playwright 最佳实践 API（`getByTestId` / `getByRole` / `getByLabel` / `getByPlaceholder` / `locator`）的优先级映射器。
  3. 编写零外部运行时依赖的轻量 `createDeferred()` 与 `page.route()` 屏障编排代码模板，仅在存在 `required: true` 或 `isInversion: true` 边时注入。
- **验收标准**：
  - 单元测试覆盖无网络依赖、普通 Mock 响应、以及多条竞态屏障边的 IR 转换逻辑，生成结构清晰无冗余模板代码。

### - [x] T25：`@rebug/codegen` Playwright `.spec.ts` 生成器与独立可执行性验证
- **目标目录**：`packages/codegen/src/generator.ts`
- **实现要求**：
  1. 实现 `generatePlaywrightTest(bundle, options): Promise<GeneratedTestFile>`，集成 `Prettier` 自动格式化输出美观的 TypeScript 代码。
  2. **断言自动反转**：将 `dom-state` 异常特征反转为回归期正常断言（如 `not.toContainText`）；将 `js-error` 转为 `expect(pageErrors).toEqual([])`；将 `http-error` 转为状态码非 5xx 断言；并生成详细头部注释（来源包、约简率、必要竞态边说明）。
  3. 支持 `mode: 'mock' | 'live'` 两种生成风格。
- **验收标准**：
  - 自动化验证测试将 BB-01 与 BB-03 生成的 `.spec.ts` 写入临时目录：
    1. 通过 `tsc --noEmit` 严格类型校验（0 错误）；
    2. 针对 BugBench `buggy` 态运行 `playwright test` 稳定 **FAIL**（精准捕获 Bug）；
    3. 针对 BugBench `fixed` 态运行 `playwright test` 稳定 **PASS**！

### - [x] T26：`@rebug/engine` 修复后自动回归验证器（`Verifier`）
- **目标目录**：`packages/engine/src/verify/`
- **实现要求**：
  1. 实现 `FixVerifier`：针对目标 URL 连续执行 $K$ 轮（默认 5 轮）最坏竞态时序重放。
  2. 执行三重门禁校验：① 原目标 Bug Oracle 0 次触发；② 无新增未捕获 JS 异常；③ 无新增未预期 HTTP 5xx 错误（同时拒绝把 `INVALID` 误判为修复成功！）。
  3. 产出结构化 `VerificationReport`（逐轮状态、耗时、原失败截图 vs 修复后截图路径、综合结论 `FIXED` / `STILL_FAILING` / `BROKEN_TEST`）。
- **验收标准**：
  - 在 BugBench BB-01 与 BB-03 上测试：`buggy` 态输出 `STILL_FAILING`，切换 `fixed` 态后 5/5 轮通过并输出 `FIXED`。

### - [x] T27：`@rebug/engine` 插件宿主与 `rebug.config.ts` 加载器
- **目标目录**：`packages/engine/src/plugins/`
- **实现要求**：
  1. 导出 `defineConfig()` 与强类型插件接口：`PrivacyRulePlugin`、`RequestMatcherPlugin`、`OraclePlugin`、`CodegenHookPlugin`。
  2. 实现配置文件自动发现与加载（支持 `rebug.config.ts` / `rebug.config.mjs` / `rebug.config.json`）。
  3. 将插件钩子无缝接入 `PrivacySanitizer`、`RequestMatcher`、`OracleEvaluator` 与 `Codegen` 管线。
- **验收标准**：
  - 单元测试注册 1 个自定义脱敏规则插件与 1 个自定义 Oracle 插件，验证两者均按预期生效且不破坏默认内置行为。

### - [x] T28：`@rebug/cli` 补全 `minimize` / `generate` / `verify` 命令
- **目标目录**：`packages/cli/src/commands/`
- **实现要求**：
  1. 实现 `rebug minimize <file.rebug>`（支持 `-o`、`--concurrency`、`--max-time`、`--max-probes`、`--target`，终端实时刷新收敛进度）。
  2. 实现 `rebug generate <file.rebug>`（支持 `-o <path.spec.ts>`、`--mode mock|live`、`--target`）。
  3. 实现 `rebug verify <file.rebug>`（支持 `--target`、`--mode`、`--runs`、`--json`，验证失败返回非零退出码以便接入 CI）。
- **验收标准**：
  - 通过 CLI 端到端串联执行 `replay -> minimize -> generate -> verify` 跑通 BugBench BB-01 全闭环，退出码与 `--json` 输出均符合规范。

---

## Track 4：Hono 本地引擎服务、Studio UI、Tauri v2 桌面端与开源发布

### - [x] T29：`@rebug/server` 纯文件系统工作区管理器（`~/.rebug/`）
- **目标目录**：`packages/server/src/workspace/`
- **实现要求**：
  1. 实现 `FileWorkspaceStore`（零原生 C++ 依赖），默认根目录 `~/.rebug/`（支持环境变量 `REBUG_HOME` 覆写便于测试隔离）。
  2. 维护 `index.json`、`config.json`、`bundles/`、`runs/<runId>/` 目录；所有 JSON 索引更新采用 **写临时文件 + `fs.rename` 原子替换** + 进程内互斥锁，防止并发写入损坏索引。
  3. 实现导入/列表/删除复现包、记录每次 `replay`/`minimize`/`verify` 运行摘要与产物路径、以及旧运行目录清理。
- **验收标准**：
  - 单元测试在临时目录验证并发写入 20 次索引更新不丢数据、不损坏 JSON，且断电/异常不会留下半截 `index.json`。

### - [x] T30：`@rebug/server` Hono + WebSocket 本地引擎服务与安全鉴权
- **目标目录**：`packages/server/`
- **实现要求**：
  1. 基于 **Hono + `@hono/node-server` + `@hono/node-ws`** 实现本地引擎服务，默认绑定 `127.0.0.1:0`（随机空闲端口）并在启动时生成 32 字节加密随机 `Bearer Token`（支持 stdout JSON 协议向 Tauri 汇报 `{ port, token }`）。
  2. 所有 `/api/*` 与 `/ws/*` 强制校验 `Authorization: Bearer <token>`（或 WS query token）及严格 Origin 校验。
  3. 实现完整 REST + WS 路由：
     - `GET/POST/DELETE /api/bundles`、`GET /api/bundles/:id/detail`（返回事件、网络、因果图、脱敏报告、截图）
     - `POST /api/runs/replay`、`POST /api/runs/minimize`、`POST /api/runs/verify`、`POST /api/runs/:id/cancel`
     - `POST /api/codegen`（返回格式化后的 `.spec.ts` 内容）
     - `WS /ws/runs/:id`（实时推流步骤执行日志、网络屏障放行状态、约简收敛进度与最终结果）
  4. 导出 Hono `AppType` 供前端实现端到端 RPC 类型安全。
- **验收标准**：
  - 集成测试验证无 Token / 错误 Token 请求全部返回 `401`；
  - 带正确 Token 调用导入 `.rebug` → 发起 `replay` → 通过 WebSocket 收到实时事件流直至 `REPRODUCED` 完成。

### - [x] T31：`apps/studio-ui` 前端底座、工作区列表与复现包导入页
- **目标目录**：`apps/studio-ui/`
- **实现要求**：
  1. 初始化 **React 19 + Vite + Tailwind CSS + shadcn/ui**，设计精致专业的深色/浅色双主题开发者工具界面。
  2. 封装统一连接适配器：自动识别运行环境（在 Tauri v2 中调用 `invoke('get_engine_connection')` 获取端口与 Token；在 `--web` 浏览器模式下读取同源配置），建立类型安全的 Hono API 客户端与 WebSocket 订阅 Hook。
  3. 实现主布局：左侧工作区历史复现包列表（带验证状态徽标、搜索筛选、拖放 `.rebug` 导入区）+ 顶部全局操作栏（重放 / 约简 / 生成代码 / 修复验证）+ 详情标签页切换。
- **验收标准**：
  - `pnpm --filter @rebug/studio-ui typecheck` 与 `build` 通过；
  - 联调本地 Hono 服务，可拖放导入 `.rebug` 文件并正常展示概览卡片与工作区列表。

### - [x] T32：`apps/studio-ui` 自研 SVG 交互-网络竞态瀑布图（Timeline & Race Waterfall）
- **目标目录**：`apps/studio-ui/src/components/waterfall/`
- **实现要求**：
  1. 基于 React + SVG 实现高性能交互式时间轴：
     - 支持水平缩放与时间刻度标尺（ms）；
     - 上轨渲染用户操作锚点（Click/Fill/Navigate）与异常触发红标；
     - 下轨渲染每个网络请求的起止耗时泳道条（按状态码着色，显示 Method/Path/耗时）。
  2. 自动为 `isInversion: true` 的并发倒置请求对绘制高亮弯曲连线，并对 `required: true` 的必要竞态边附加醒目标签。
  3. 点击任意操作或网络条弹出右侧检查抽屉（展示多策略 Locator、脱敏后 Headers/Body、触发归属与因果边关系）。
- **验收标准**：
  - 加载 BB-01 与 BB-03 的 `.rebug` 包，瀑布图清晰直观呈现搜索请求交叉倒置与异常点，缩放与点击检查流畅无卡顿。

### - [x] T33：`apps/studio-ui` 实时重放控制台与修复验证对比视图
- **目标目录**：`apps/studio-ui/src/components/runner/`
- **实现要求**：
  1. 实现重放控制栏：配置 Target URL、切换 Mock / Live-Proxy 模式、勾选有头调试（Headed）与慢放倍速（0.5x / 1x / 2x），支持一键启动与中途取消。
  2. 通过 WebSocket 实时滚动展示步骤执行状态、网络屏障挂起/释放事件、Oracle 判定结果与异常详情。
  3. 实现修复验证（Verify）面板：配置连续压测轮次，直观展示各轮通过情况与**原始失败截图 vs 修复后截图并排/滑块对比视图**。
- **验收标准**：
  - 在界面中对 BB-01 分别指向 `buggy` 与 `fixed` 地址执行重放和验证，实时日志流畅更新，验证结论与截图对比显示准确。

### - [x] T34：`apps/studio-ui` 约简收敛工作台、脱敏审计页与 Playwright 代码导出器
- **目标目录**：`apps/studio-ui/src/components/minimizer/`、`privacy/`、`codegen/`
- **实现要求**：
  1. **约简工作台**：启动分层 `ddmin`，实时绘制步数收敛折线图，左右对比“原始操作流（被剪步骤删除线）”与“最小操作流 + 必要竞态边”，一键将 `.min.rebug` 加入工作区。
  2. **隐私审计视图**：结构化展示 `privacy-report.json` 中的敏感类型统计、脱敏字段路径清单与安全状态徽标。
  3. **Playwright 代码导出器**：切换 Mock/Live 生成风格，提供 TypeScript 语法高亮预览、一键复制与保存至本地项目文件（Tauri 下调用原生保存对话框，Web 下触发浏览器下载）。
- **验收标准**：
  - 在 Studio UI 中完整跑通“加载 BB-03 → 实时约简 → 查看收敛曲线 → 预览并导出 `.spec.ts`”全链路无报错。

### - [x] T35：`@rebug/cli` 补全 `rebug studio` 命令（支持桌面与 `--web` 降级）
- **目标目录**：`packages/cli/src/commands/studio.ts`
- **实现要求**：
  1. 实现 `rebug studio [file.rebug]`：支持 `--web`、`--port`、`--no-open` 参数。
  2. 在 `--web` 模式（或未安装桌面客户端时），启动 `@rebug/server` 并由 Hono 静态托管预构建的 `@rebug/studio-ui` 静态资源，自动在默认浏览器打开带一次性初始化路径的本地工作台（同时如传入 `[file.rebug]` 则自动导入并定位至该包）。
- **验收标准**：
  - 执行 `rebug studio ./examples/bugbench/fixtures/bb01.rebug --web --no-open`，服务正常启动，访问页面成功渲染 Studio 并自动打开目标复现包。

### - [x] T36：`apps/studio-desktop` Tauri v2 原生桌面壳层与进程托管
- **目标目录**：`apps/studio-desktop/`
- **实现要求**：
  1. 初始化 **Tauri v2** 项目（`src-tauri/`），前端直接加载 `apps/studio-ui` 构建产物。
  2. 在 `tauri.conf.json` 中注册 `.rebug` 系统文件关联（File Association），支持用户双击 `.rebug` 文件冷启动或唤起已有实例打开该包。
  3. 在 Rust 后端实现本地 Hono 引擎进程管理器：自动定位 Node 与 `@rebug/server` 入口，拉起子进程并解析其 stdout 输出的 `{ port, token }`；暴露 Tauri Command `get_engine_connection()` 与 `get_initial_bundle_path()` 给前端；应用退出或异常崩溃时确保子进程及残留 Playwright 进程被彻底清理。
  4. 集成 Tauri 原生文件打开/保存对话框插件（`tauri-plugin-dialog`）与拖拽文件监听；若本机缺少 Node 或 Playwright 浏览器，展示友好的引导检测页。
- **验收标准**：
  - `cargo check` 与 `pnpm --filter @rebug/studio-desktop build` 在 Windows 环境下零报错完成打包（产出 `.msi`/`.exe`）；
  - 启动桌面应用后自动连接本地 Hono 服务，完整执行一次重放、约简与原生保存 `.spec.ts`，关闭窗口后确认无残留后台 Node 进程。

### - [x] T37：全链路质量门禁、量化评测与 GitHub Actions CI/CD 流水线
- **目标目录**：`.github/workflows/` & `scripts/benchmark/`
- **实现要求**：
  1. 编写自动化综合评测脚本，针对 BugBench 6 大场景运行并输出量化指标报告（复现率、约简率与耗时、隐私明文零泄露检验、生成 `.spec.ts` 独立可执行率）。
  2. 配置 `.github/workflows/ci.yml`：每次 Push / PR 自动运行 `pnpm typecheck`、`pnpm test`、`pnpm build`、WXT 扩展构建与 BugBench Playwright E2E 门禁。
  3. 配置 `.github/workflows/release.yml`：推送 `v*` Tag 时自动构建 Tauri v2 跨平台安装包（Windows/macOS/Linux）、WXT Chrome/Firefox 扩展 ZIP、以及 npm 发布的 Dry-Run/Publish 流水线。
- **验收标准**：
  - 本地全量 `pnpm typecheck && pnpm test && pnpm build` 与 BugBench E2E 评测全部通过并满足 [04-开发路线图与验证方案.md](./04-开发路线图与验证方案.md) 第 3 节基线指标；
  - 迁移前的源代码已通过 GitHub Actions CI。新仓库发布前应复验。托管机首次启动单列，后两次独立启动均须低于 1500 ms。本机从第一次起严格计时。
  - 本地安装包体积门禁覆盖 Windows MSI 和 NSIS。跨平台分发另在 T38 核验，Linux AppImage 仍超出 15 MB 目标。

### - [x] T38：开源发布文档打磨、打 `v1.0.0` Tag 并将仓库转为 Public
- **目标目录**：根目录（`README.md`, `README.zh-CN.md`, `CONTRIBUTING.md`, `SECURITY.md`, `CHANGELOG.md`）
- **实现要求**：
  1. 编写高质量英文与中文 `README.md`（项目徽章、痛点对比、核心特性、快速上手 `npx rebug` / 扩展安装 / 桌面端下载、架构图与 BugBench 演示 GIF/截图）。
  2. 编写 `CONTRIBUTING.md`（本地开发环境搭建、Monorepo 结构、PR 规范）、`SECURITY.md`（本地优先安全模型说明与漏洞上报方式）及 `CHANGELOG.md`。
  3. 全局安全审计：确认仓库历史中无任何敏感凭证、私有路径或调试垃圾文件。
  4. 打 `v1.0.0` Tag 推送触发正式 Release，并**经用户最终确认后**执行 `gh repo edit --visibility public --accept-visibility-change-consequences` 将 GitHub 仓库从 Private 正式设为 Public！
- **验收标准**：
  - 全部文档链接有效、CI 全绿、`v1.0.0` Release 产物完整，用户确认后仓库成功转为开源公开状态。
