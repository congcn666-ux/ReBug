# ReBug 多 Agent 接力开发规范（AGENTS.md）

本项目采用 **单主线多 Agent 接力开发模式**（因单个模型额度有限，会频繁切换不同模型/新会话继续在同一仓库上顺次推进，**并非**多 Agent 并行分叉开发）。

所有接入本仓库的 AI Agent 必须严格遵守以下工程纪律。

---

## 1. 接手启动 SOP（每次新会话必做）

开始任何编码工作前，必须先按顺序阅读以下文件：
1. **[HANDOFF.md](./HANDOFF.md)** — 获取当前进度、`Next Task`、最近一次验证通过的 Commit、环境状态与避坑备忘录。
2. **[docs/TASKS.md](./docs/TASKS.md)** — 查看当前待做任务的完整「实现要求」与「验收标准」。
3. 按需查阅 **[docs/02-技术选型与系统架构.md](./docs/02-技术选型与系统架构.md)** 与 **[docs/03-核心功能详细实现方案.md](./docs/03-核心功能详细实现方案.md)**，严格遵守既定架构、协议与技术栈，**不得擅自更换技术选型**（如擅自引入 `better-sqlite3` 等原生 C++ Node 插件、或将 Hono 换成 Express）。
4. 运行 `git status` 与 `git log -n 5 --oneline` 确认工作区干净且同步至远端最新提交（`git pull --ff-only`）。

---

## 2. 强制 Git 分支、微提交与推送规范（防额度中断丢进度）

由于随时可能因额度耗尽而中断交接，**严禁在本地积攒大量未提交代码！** 同时为了保持 `main` 分支始终干净可发布，遵循**特性分支 + 微提交 + 阶段合龙**策略：

### 2.0 分支与里程碑策略
- **`main` 分支**：受保护主线，始终保持全量 `typecheck` / `build` / `test` 通过。
- **Track 特性分支**：每个 Track 在独立分支上顺次推进（如 `feat/track-2-engine`、`feat/track-3-minimizer-codegen`、`feat/track-4-studio-desktop`），**接手 Agent 必须先 `git checkout <当前 HANDOFF.md 指定分支>` 并 `git pull --ff-only`**，在该分支上持续微提交并立刻 `git push -u origin <branch>`。
- **Track 合龙与 Tag**：当一个 Track 全部 Task 验收通过且全量回归测试全绿后，通过 `git checkout main` → `git merge --no-ff <branch>` 合并回 `main`、打里程碑 Tag（如 `v0.2.0-track2`、`v0.3.0-track3`、`v1.0.0`），并推送 `main` 与标签至 GitHub。
- **单条纯命令原则**：执行 `git add -A`、`git commit -m "..."`、`git push origin <branch>` 时尽量作为单条纯命令运行（不拼接分号与 `$LASTEXITCODE` 变量），以便宿主客户端记忆前缀自动放行。

### 2.1 明确界定“每完成一点”的粒度（Micro-Checkpoint）
满足以下 **任一条件** 时，必须立即执行验证、更新交接状态、`git commit` 并 `git push`：
1. **完成 1 个完整 Task**（`docs/TASKS.md` 中的 1 条 `Txx`）→ **必须立刻提交并推送**；
2. **大任务拆段提交**：若某个 Task 工作量较大，每完成其中 **1 个可独立通过 `typecheck` 的逻辑子模块**（通常改动 **3~8 个文件** 或 **150~400 行有效代码**，或持续编码约 **15~25 分钟**），必须提交一次中间 Checkpoint（例如 `feat(engine): implement barrier deferred gates (part 1/2) [T16]`），并更新 `HANDOFF.md` 写清剩余部分，立刻推送！
3. **额度/上下文预警紧急保存**：若察觉即将触及上下文或额度上限且当前 Task 尚未收尾：
   - 若当前代码能通过 `pnpm typecheck`：以 `wip(<scope>): partial [Txx] <已完成内容>` 提交至 `main` 并在 `HANDOFF.md` 中逐条写明剩余未完项，然后 `git push origin main`。
   - 若当前代码暂时无法编译通过：严禁破坏 `main`！立即切出临时分支 `git checkout -b wip/Txx`，提交并 `git push -u origin wip/Txx`，同时在 `HANDOFF.md` 顶部醒目标注该分支名与断点位置，确保下一任 Agent 100% 接得上。

### 2.2 提交前必跑检查
- 至少保证本次修改涉及的包通过 `pnpm --filter <pkg> typecheck` 与相关 `vitest` / `playwright` 测试。
- 整个 Track 节点或公共协议包变更时，跑一次全量 `pnpm typecheck && pnpm test`。
- 提交前检查 `git status` / `git diff --stat`，严禁误提交 `.env`、个人密钥、超大临时文件或无用调试日志。

### 2.3 Commit Message 规范（Conventional Commits）
格式：`<type>(<scope>): <concise summary> [Txx]`
- `type`：`feat` / `fix` / `test` / `refactor` / `docs` / `chore` / `ci` / `wip`
- `scope`：`root` / `protocol` / `privacy` / `capture-core` / `extension` / `sdk` / `engine` / `codegen` / `server` / `cli` / `studio-ui` / `studio-desktop` / `bugbench`
- 示例：
  - `feat(protocol): add core schemas and zod validators [T02]`
  - `feat(engine): add action-network barrier coordinator (part 1/2) [T16]`
  - `chore(root): update handoff status after T02`（推荐将 `docs/TASKS.md` 与 `HANDOFF.md` 的状态更新直接合并在对应 Task 的 commit 中一起推送！）

### 2.4 状态同步铁律
每完成 1 个 Task，**同一个 Commit 内必须同步完成**：
1. 在 [docs/TASKS.md](./docs/TASKS.md) 中把对应 `- [ ] Txx` 改为 `- [x] Txx`，并更新顶部总进度数字。
2. 更新 [HANDOFF.md](./HANDOFF.md) 中的 `Next Task`、`Last Verified Commit`、`Progress`、最新验证命令结果、关键避坑记录与 `Relay Log`。
3. 执行 `git push origin main` 确认远端 GitHub 仓库已安全同步。

---

## 3. GitHub 仓库可见性与安全红线

- **仓库在 `T38` 完成前必须保持 Private（私有）**，严禁任何 Agent 提前将其改为 Public。
- 仅在 `T38` 全部质量门禁、安全审计通过且获得用户明确确认后，方可执行公开切换。
- 严禁在任何代码、测试固件或日志中提交真实密码、Token、身份证号、手机号等敏感信息（隐私测试样本必须全部使用虚构数据）。

---

## 4. 本机环境与架构红线备忘

- **操作系统 / Shell**：Windows，默认终端为 PowerShell 5.1（注意不要在 PowerShell 5.1 中使用 `&&` 链式语法，使用 `;` 并检查 `$LASTEXITCODE`）。
- **核心架构约束（不可违背）**：
  1. **零原生 C++ Node 依赖**：工作区存储必须坚持纯文件系统 + 原子写入 JSON 索引（`~/.rebug/`），禁止引入 `better-sqlite3` 等需本地编译的 Node Native Addon。
  2. **Fetch Hook 无侵入性**：Main-World 拦截 `fetch` 必须先 `response.clone()` 再异步读响应体，绝不能消耗业务代码的 `ReadableStream`。
  3. **网络锚点输入拆分**：`Action Normalizer` 合并连续输入为 `fill` 时，一旦两次输入之间存在已发出的网络请求 `startSeq`，必须拆分为两条独立输入动作，否则会破坏搜索竞态复现。
  4. **三态 Oracle 判定**：引擎必须严格区分 `REPRODUCED`、`NOT_REPRODUCED` 与 `INVALID`（元素定位超时/流程中断），严禁把 `INVALID` 当作“Bug 已修复”。
  5. **本地引擎安全**：`@rebug/server`（Hono）必须仅绑定 `127.0.0.1` 随机空闲端口并强制校验 32 字节一次性 `Bearer Token` 与 `Origin`。
