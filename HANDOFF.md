# ReBug 开发交接

## 当前状态

- 进度为 38 / 38。T01 至 T38 已全部完成。
- 独立干净仓库已按用户确认转为 Public，旧历史仓库保持 Private 只读归档。
- `v1.0.0` 已在 `main` 上合龙、打标签并发布至 GitHub Releases（包含三平台桌面安装包、Chrome/Firefox 扩展 ZIP、8 个 npm 离线归档与 `SHA256SUMS`）；npm registry 发布暂未启用，待后续按需配置 Trusted Publishing 后单独执行。

## 验证记录

- 本机全量验证（Node.js 24、pnpm 11.7.0、稳定版 Rust）：`pnpm build`（12/12）、`pnpm typecheck`（22/22）、`pnpm test`（103/103）、`pnpm run test:e2e`（20/20）、`pnpm benchmark`（19/19 门禁，Mock + Live 240/240，BB-03 约简 35 → 4 步，12 组生成测试全通，隐私 0 泄露）及隔离桌面原生 E2E（就绪耗时 566 ms / 515 ms）均已通过。
- GitHub Actions 公开仓库验证：`CI` 全量门禁与三平台 `Release` 打包预检（Windows MSI/NSIS、macOS Universal DMG 及双架构校验、Linux DEB/AppImage、扩展 ZIP、8 个 npm 离线包）均已全绿通过。
- 已知说明：Linux AppImage 包含自足运行时依赖，体积约 86 MiB（高于 15 MB 初始目标）；macOS 与 Linux 安装包已完成 CI 构建与格式/双架构校验，真机交互验收待后续社区反馈补充。

## 后续维护注意

1. 保留本地匿名 Git 身份（`ReBug Contributors <contributors@rebug.invalid>`）。提交前检查作者、提交者与标签元数据，文档仅记录工程事实，严禁引入个人路径、真实账号信息或真实录制数据。
2. 如需启用 npm 公开包发布，先在 npmjs.org 为 8 个 `@rebug/*` 包配置 Trusted Publishing 及仓库 `release` 环境，再通过 `release.yml` 的受控手动分发执行。

## 接力记录

- T38 收官完成：建立干净独立仓库基线，确认旧仓库私有归档且未登录 404，经用户确认转为 Public，完成公开仓库 CI 与三平台打包全绿复验，更新 `v1.0.0` 正式文档并发布 GitHub Release。
