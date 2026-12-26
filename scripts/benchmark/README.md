# BugBench 评测

先在根目录执行 `pnpm install --frozen-lockfile` 和 `pnpm build`。安装 Chromium 或使用本机 Edge / Chrome，然后执行 `pnpm benchmark`。评测仅访问随测试启动的本地 BugBench。浏览器以无头模式运行。

综合评测结果写入 `scripts/benchmark/results/benchmark.json`，独立桌面测试另写 `scripts/benchmark/results/desktop.json`。Windows CI 先验证桌面再运行综合评测并归档这两个文件。进程退出码为 0 且所有门禁为 true 才代表整轮通过，中断留下的文件只可用于排查问题。

本机从首次启动起测量两次。GitHub 托管 Windows 虚拟机使用自身桌面，关闭 GPU 加速，额外单列机器首次启动的 `firstLaunchMs`。首轮必须完成重放、约简、保存、单实例唤起和正常退出，此轮耗时不计入 1500 ms 门禁。随后两次计时均重新创建进程、工作区和 WebView2 配置，`readyMs` 中两次都必须低于 1500 ms。报告托管机性能时应同时列出首次和后续两次用时。

服务端独立统计 API 请求次数。Mock 组要求没有请求到达后端，Live 缺陷版每轮要求后端调用数与该场景录制请求数一致。并行执行的生成测试分开使用两个本机端口，避免混淆 Mock 和 Live 的流量。CPU 采样在 CDP 主线程时钟连续两次非零且递增后才开始，排除 Windows Chromium 在空闲页上也会出现的初次计时跳变。计时器不可用时评测失败。

- 六个场景各跑 20 次 Mock、20 次 Live，分别以 95% 和 90% 为下限。每组加一次修复版对照，必须返回 `NOT_REPRODUCED`。BugBench 服务端延时系数为 0.2。BB-05 脱敏后两组均要求 100% 复现，额外检查解包后手机号、证件号、邮箱原文及手机号假名的一致性。
- BB-01 校验搜索框与结果错配，检查精简包中唯一的倒置边。BB-03 通过真实页面取得进入结算页后的 sessionStorage 检查点，35 步约简后要求至多 4 步。没有此检查点时需保留进入结算页的第 5 步，由引擎 E2E 单独覆盖。
- 在仓库外创建临时工程，仅链接 Playwright 和 Node 类型，执行严格类型检查。每个场景的每种模式计一组，要求缺陷版因指定证据失败且修复版通过。超时、跳过和缺失结果均算失败。
- SDK 开销以 BB-03 上每 80 ms 一次筛选点击、每轮 40 次为样本。交替测量三组未加载 SDK 与开启环形缓冲的页面。以 CDP 主线程时间占墙钟时间的比例计算 CPU 增量中位数，门限为 2 个百分点。比较每组 JS 堆采样峰值和渲染进程工作集的首尾较高值，最大增量均须低于 50 MB。短时瞬态峰值和其他站点的负载不在该样本覆盖范围内。
- 检查本机已安装 CLI 生产依赖树中的原生扩展文件与安装脚本。在 Windows 上另查本版本 MSI 和 NSIS 均小于 15 MB。桌面冷启动使用 `python apps/studio-desktop/scripts/windows-qa.py` 在独立 Windows 桌面测试，记录新工作区从启动到可用的时间，包含连接 WebView2 调试会话的开销。禁止直接在工作桌面启动原生测试。
