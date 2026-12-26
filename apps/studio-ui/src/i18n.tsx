import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

export type Locale = 'en' | 'zh-CN';
export type LanguagePreference = 'system' | Locale;

export const LANGUAGE_STORAGE_KEY = 'rebug-language';

export function detectSystemLocale(): Locale {
  if (typeof navigator === 'undefined') return 'en';
  const candidates = navigator.languages?.length ? navigator.languages : [navigator.language];
  for (const lang of candidates) {
    if (!lang) continue;
    const lower = lang.toLowerCase();
    if (lower.startsWith('zh')) return 'zh-CN';
    if (lower.startsWith('en')) return 'en';
  }
  return 'en';
}

export function readLanguagePreference(): LanguagePreference {
  try {
    const saved = localStorage.getItem(LANGUAGE_STORAGE_KEY);
    if (saved === 'en' || saved === 'zh-CN' || saved === 'system') return saved;
  } catch {
    // Ignore storage read errors in restricted contexts.
  }
  return 'system';
}

export function resolveLocale(pref: LanguagePreference = readLanguagePreference()): Locale {
  return pref === 'system' ? detectSystemLocale() : pref;
}

const en = {
  localeTag: 'en-US',
  languageName: 'English',
  verifyLabels: {
    fixed: 'Fixed',
    'still-failing': 'Still Failing',
    unverified: 'Unverified',
  },
  header: {
    toggleWorkspace: 'Toggle workspace',
    localEngine: 'Local Engine',
    toggleTheme: 'Toggle theme',
    openSettings: 'Settings',
  },
  sidebar: {
    workspace: 'Workspace',
    refreshWorkspace: 'Refresh workspace',
    searchPlaceholder: 'Search name or site',
    filter: 'Verification status',
    all: 'All statuses',
    clear: 'Clear filters',
    noMatches: 'No matching recordings found',
    emptyHint: 'Imported recordings will appear here',
    importDrop: 'Import or drop .rebug',
  },
  imports: {
    title: 'Recording imports',
    progress: (n: number, total: number) => `Importing ${n} of ${total}`,
    summary: (n: number, total: number) => `Imported ${n} of ${total}`,
    tooLarge: 'Choose a recording of 64 MiB or less.',
  },
  empty: {
    loading: 'Loading recording',
    loadingList: 'Loading workspace',
    listFailed: 'Could not refresh the workspace.',
    recordingFailed: 'Could not open this recording',
    retry: 'Try again',
    open: 'Open a recording',
    hint: 'Drop a .rebug file to inspect actions, network requests, and failures.',
    chooseFile: 'Choose file',
    dropOverlay: 'Drop to import recording',
    close: 'Close',
    startupFailed: 'Unable to start Studio',
    reconnect: 'Reconnect',
  },
  settings: {
    title: 'Settings',
    close: 'Close settings',
    languageLabel: 'Language',
    languageHint: (detected: string) => `System language: ${detected}`,
    followSystem: 'System',
    english: 'English',
    chinese: '简体中文',
    themeLabel: 'Appearance',
    dark: 'Dark',
    light: 'Light',
    aboutLabel: 'About',
    version: 'Version',
    license: 'License',
    enginePort: 'Local Engine Port',
  },
  inspector: {
    streamDisconnected: 'Connection lost. The run may still be active. Check the local engine and reconnect.',
    reconnecting: 'Reconnecting to the current run…',
    partialLog: 'Some events are missing. The log and round history may be incomplete.',
    replay: 'Replay',
    minimize: 'Minimize',
    generateCode: 'Generate Test',
    verifyFix: 'Verify Fix',
    detailsAria: 'Recording details',
    tabs: {
      overview: 'Overview',
      waterfall: 'Race Waterfall',
      run: 'Run Console',
      privacy: 'Privacy Audit',
      code: 'Regression Test',
    },
  },
  overview: {
    actions: 'Actions',
    network: 'Network',
    races: 'Race Conditions',
    redactions: 'Redactions',
    bugOracle: 'Bug Oracle',
    requiredRace: 'Required Race',
    responseInversion: 'Response Inversion',
    overlapMs: (ms: number) => `Overlap ${ms} ms`,
    actionLog: 'Action Log',
    stepCount: (n: number) => `${n} steps`,
    columns: {
      index: '#',
      time: 'Time',
      action: 'Action',
      target: 'Target Element',
      value: 'Value',
    },
    oracle: {
      containsText: 'contains text',
      equalsText: 'equals text',
      attributeEquals: (name: string) => `attribute ${name} equals`,
      exists: 'exists',
      notExists: 'does not exist',
      httpError: (pattern: string, codes: string) => `${pattern} returned ${codes}`,
      consoleError: (pattern: string) => `Console error matches ${pattern}`,
      jsError: (pattern: string) => `Script error matches ${pattern}`,
      customScript: 'Custom assertion evaluates to true',
    },
  },
  waterfall: {
    title: 'Request Timeline',
    zoomOut: 'Zoom out timeline',
    search: 'Find by URL, method, status or ID',
    clear: 'Clear request search',
    noMatch: 'No matches',
    previous: 'Previous request',
    next: 'Next request',
    inspect: 'Inspect',
    resetZoom: 'Reset zoom',
    zoomIn: 'Zoom in timeline',
    svgAria: 'Action and network waterfall',
    relativeTime: 'Relative time / ms',
    actionsRow: (n: number) => `Actions · ${n}`,
    diagnosticsRow: (n: number) => `Diagnostics · ${n}`,
    actionAria: (i: number, type: string) => `Action ${i} ${type}`,
    diagnosticAria: (msg: string) => `Diagnostic ${msg}`,
    aborted: 'Aborted',
    noNetwork: 'No network requests in this recording',
    requiredRace: 'Required Race',
    inversion: 'Inversion',
    footer: (edges: number, required: number, noDiag: boolean) =>
      `${edges} race ${edges === 1 ? 'edge' : 'edges'} · ${required} required` +
      (noDiag ? ' · no failure timestamp recorded' : ''),
    drawerAria: 'Event inspector',
    closeDrawer: 'Close inspector',
    actionDetails: 'Action Details',
    networkRequest: 'Network Request',
    diagnosticDetails: 'Diagnostic Details',
    locatorStrategy: 'Locator Strategy',
    actionHeading: 'Action',
    responseHeading: (status: number | undefined) =>
      `Response · ${status ?? 'N/A'}`,
    triggerAttribution: 'Trigger Attribution',
    responseOrder: 'Response Order',
    requiredSuffix: ' (required)',
    none: 'None',
  },
  runner: {
    kinds: {
      replay: 'Replay',
      minimize: 'Minimize',
      verify: 'Verify Fix',
    },
    startButton: {
      replay: 'Start Replay',
      minimize: 'Start Minimization',
      verify: 'Start Verification',
    },
    stages: {
      'request-in-flight': 'Request in flight',
      'request-waiting-predecessors': 'Waiting for predecessors',
      'request-fulfilled': 'Response released',
      'request-aborted': 'Request aborted',
      'deadlock-guard-triggered': 'Deadlock guard triggered',
    },
    targetUrl: 'Target URL',
    networkMode: 'Network Mode',
    playbackSpeed: 'Playback Speed',
    verifyRuns: 'Verification Runs',
    headedDebug: 'Headed Browser',
    cancel: 'Cancel',
    cancelling: 'Cancelling…',
    roundResults: 'Round Results',
    passedOf: (passed: number, total: number) => `Passed ${passed} / ${total}`,
    roundLabel: (n: number) => `Round ${n}`,
    eventLog: 'Event Log',
    running: 'Running',
    entryCount: (n: number) => `${n} entries`,
    emptyLog: 'Start a run to inspect actions, network barriers, and oracle verdicts.',
    replayStarted: (url: string) => `Replay started · ${url}`,
    actionDone: (id: string, strategy?: string) =>
      `Action done · ${id}${strategy ? ' ' + strategy : ''}`,
    actionError: (error: string) => `Action failed · ${error}`,
    roundLog: (round: number, verdict: string, reason: string) =>
      `Round ${round} · ${verdict} · ${reason}`,
    progressLog: (stage: string, probes: number, best: number) =>
      `${stage} · ${probes} probes · ${best} steps kept`,
    runCancelled: 'Run cancelled',
    runFinished: 'Run finished',
    originalShot: 'Original Failure Screenshot',
    currentShot: 'Current Run Screenshot',
    noOriginalShot: 'No screenshot attached to recording',
    shotFailed: 'Failed to load screenshot',
    shotLoading: 'Loading screenshot…',
  },
  reduction: {
    title: 'Minimization Progress',
    originalPath: 'Original path',
    meta: (stage: string, round: number, probes: number) =>
      `${stage} · Round ${round} · ${probes} probes`,
    stepsTransition: (from: number, to: number) => `${from} → ${to} steps`,
    reductionRate: (pct: string) => `${pct}% reduction`,
    currentShortest: 'Current shortest path',
    curveAria: 'Step convergence curve',
    originalActions: (n: number) => `Original Actions · ${n}`,
    minimizedActions: (n: number) => `Minimized · ${n}`,
    requiredRaces: 'Required Races',
    none: 'None',
    addToWorkspace: 'Add to Workspace',
  },
  audit: {
    title: 'Redaction Report',
    sanitized: 'Redacted',
    unverified: 'Unverified',
    summary: (total: number, pseudo: boolean) =>
      `${total} replacements · ${pseudo ? 'Consistent pseudonymization enabled' : 'Pseudonymization disabled'}`,
    matchedFields: 'Matched Fields',
    pathsOnlyHint: 'Paths and rules only',
    noHits: 'No sensitive fields matched in this recording.',
    columns: {
      path: 'Field Path',
      category: 'Category',
      rule: 'Rule',
      count: 'Count',
    },
  },
  codegen: {
    generating: 'Generating…',
    failed: 'Generation failed',
    modeAria: 'Generation mode',
    copy: 'Copy',
    copied: 'Copied',
    saveTest: 'Save Test',
    saved: 'Saved',
    downloadStarted: 'Download started',
    cancelled: 'Cancelled',
  },
  connection: {
    authExpired: 'Session expired. Reopen Studio from ReBug.',
    badRequest: 'Invalid recording format or request parameters.',
    notFound: 'Recording not found. Refresh the workspace.',
    httpError: (status: number) => `Engine request failed (HTTP ${status})`,
    noBrowser:
      'Unable to launch a browser. Install Edge or Chrome, or run npx playwright install chromium, then reopen Studio.',
    needLaunchLink: 'Open Studio using the launch URL printed by `rebug studio --web`.',
    invalidFileExt: 'Only .rebug or .min.rebug files are supported.',
  },
};

const zhCN: typeof en = {
  localeTag: 'zh-CN',
  languageName: '简体中文',
  verifyLabels: {
    fixed: '已修复',
    'still-failing': '仍失败',
    unverified: '待验证',
  },
  header: {
    toggleWorkspace: '切换工作区',
    localEngine: '本地引擎',
    toggleTheme: '切换主题',
    openSettings: '设置',
  },
  sidebar: {
    workspace: '工作区',
    refreshWorkspace: '刷新工作区',
    searchPlaceholder: '搜索名称或站点',
    filter: '验证状态',
    all: '全部状态',
    clear: '清除筛选',
    noMatches: '未找到匹配的复现包',
    emptyHint: '导入的复现包会显示在这里',
    importDrop: '导入或拖入 .rebug',
  },
  imports: {
    title: '复现包导入情况',
    progress: (n: number, total: number) => `正在导入第 ${n} 个，共 ${total} 个`,
    summary: (n: number, total: number) => `已导入 ${n} 个，共 ${total} 个`,
    tooLarge: '请选择不超过 64 MiB 的复现包。',
  },
  empty: {
    loading: '正在加载复现包',
    loadingList: '正在加载工作区',
    listFailed: '刷新工作区失败。',
    recordingFailed: '无法打开此复现包',
    retry: '重试',
    open: '打开复现包',
    hint: '拖入 .rebug 文件，查看操作、请求和异常的发生顺序。',
    chooseFile: '选择文件',
    dropOverlay: '松开以导入复现包',
    close: '关闭',
    startupFailed: '工作台暂时无法启动',
    reconnect: '重新连接',
  },
  settings: {
    title: '设置',
    close: '关闭设置',
    languageLabel: '界面语言',
    languageHint: (detected: string) => `系统语言为${detected}`,
    followSystem: '跟随系统',
    english: 'English',
    chinese: '简体中文',
    themeLabel: '界面外观',
    dark: '深色',
    light: '浅色',
    aboutLabel: '关于',
    version: '版本',
    license: '许可证',
    enginePort: '本地引擎端口',
  },
  inspector: {
    streamDisconnected: '连接中断，任务可能仍在运行。请检查本地引擎并重新连接。',
    reconnecting: '正在重新连接当前任务…',
    partialLog: '部分事件缺失，运行日志和轮次记录可能不完整。',
    replay: '重放',
    minimize: '约简',
    generateCode: '生成代码',
    verifyFix: '修复验证',
    detailsAria: '复现包详情',
    tabs: {
      overview: '概览',
      waterfall: '竞态瀑布图',
      run: '运行控制台',
      privacy: '脱敏审计',
      code: '回归测试',
    },
  },
  overview: {
    actions: '用户操作',
    network: '网络请求',
    races: '竞态关系',
    redactions: '脱敏替换',
    bugOracle: '复现条件',
    requiredRace: '必要竞态',
    responseInversion: '响应倒置',
    overlapMs: (ms: number) => `重叠 ${ms} ms`,
    actionLog: '操作记录',
    stepCount: (n: number) => `${n} 步`,
    columns: {
      index: '序号',
      time: '时间',
      action: '动作',
      target: '目标元素',
      value: '输入值',
    },
    oracle: {
      containsText: '包含文字',
      equalsText: '文字等于',
      attributeEquals: (name: string) => `属性 ${name} 等于`,
      exists: '存在',
      notExists: '不存在',
      httpError: (pattern: string, codes: string) => `${pattern} 返回 ${codes}`,
      consoleError: (pattern: string) => `控制台错误匹配 ${pattern}`,
      jsError: (pattern: string) => `脚本异常匹配 ${pattern}`,
      customScript: '自定义断言返回真值',
    },
  },
  waterfall: {
    title: '请求时序',
    zoomOut: '缩小时间轴',
    search: '搜索网址、方法、状态码或请求 ID',
    clear: '清空请求搜索',
    noMatch: '没有匹配项',
    previous: '上一个请求',
    next: '下一个请求',
    inspect: '查看详情',
    resetZoom: '重置缩放',
    zoomIn: '放大时间轴',
    svgAria: '操作与网络瀑布图',
    relativeTime: '相对时间 / ms',
    actionsRow: (n: number) => `用户操作 · ${n}`,
    diagnosticsRow: (n: number) => `诊断事件 · ${n}`,
    actionAria: (i: number, type: string) => `操作 ${i} ${type}`,
    diagnosticAria: (msg: string) => `诊断 ${msg}`,
    aborted: '中断',
    noNetwork: '此录制没有网络请求',
    requiredRace: '必要竞态',
    inversion: '倒置',
    footer: (edges: number, required: number, noDiag: boolean) =>
      `${edges} 条竞态关系 · ${required} 条必要约束` + (noDiag ? ' · 未记录异常时间' : ''),
    drawerAria: '事件检查',
    closeDrawer: '关闭检查',
    actionDetails: '操作详情',
    networkRequest: '网络请求',
    diagnosticDetails: '异常详情',
    locatorStrategy: '定位策略',
    actionHeading: '操作',
    responseHeading: (status: number | undefined) => `响应 · ${status ?? '无'}`,
    triggerAttribution: '触发归属',
    responseOrder: '响应顺序',
    requiredSuffix: '（必要）',
    none: '无',
  },
  runner: {
    kinds: {
      replay: '重放',
      minimize: '约简',
      verify: '修复验证',
    },
    startButton: {
      replay: '开始重放',
      minimize: '开始约简',
      verify: '开始修复验证',
    },
    stages: {
      'request-in-flight': '请求发出',
      'request-waiting-predecessors': '等待前置响应',
      'request-fulfilled': '放行响应',
      'request-aborted': '已取消请求',
      'deadlock-guard-triggered': '等待超时',
    },
    targetUrl: '目标地址',
    networkMode: '网络模式',
    playbackSpeed: '重放速度',
    verifyRuns: '验证轮次',
    headedDebug: '有头调试',
    cancel: '取消',
    cancelling: '正在取消…',
    roundResults: '逐轮结果',
    passedOf: (passed: number, total: number) => `通过 ${passed} / ${total}`,
    roundLabel: (n: number) => `第 ${n} 轮`,
    eventLog: '事件日志',
    running: '运行中',
    entryCount: (n: number) => `${n} 条记录`,
    emptyLog: '启动后在此查看操作、网络屏障和断言结果。',
    replayStarted: (url: string) => `开始重放 · ${url}`,
    actionDone: (id: string, strategy?: string) =>
      `操作完成 · ${id}${strategy ? ' ' + strategy : ''}`,
    actionError: (error: string) => `操作中断 · ${error}`,
    roundLog: (round: number, verdict: string, reason: string) =>
      `第 ${round} 轮 · ${verdict} · ${reason}`,
    progressLog: (stage: string, probes: number, best: number) =>
      `${stage} · ${probes} 次探测 · 保留 ${best} 步`,
    runCancelled: '运行已取消',
    runFinished: '运行结束',
    originalShot: '原始失败截图',
    currentShot: '本次运行截图',
    noOriginalShot: '原包未附截图',
    shotFailed: '截图读取失败',
    shotLoading: '正在读取截图',
  },
  reduction: {
    title: '约简进度',
    originalPath: '原始路径',
    meta: (stage: string, round: number, probes: number) =>
      `${stage} · 第 ${round} 轮 · ${probes} 次探测`,
    stepsTransition: (from: number, to: number) => `${from} → ${to} 步`,
    reductionRate: (pct: string) => `约简率 ${pct}%`,
    currentShortest: '当前最短路径',
    curveAria: '步数收敛曲线',
    originalActions: (n: number) => `原始操作 · ${n}`,
    minimizedActions: (n: number) => `约简后 · ${n}`,
    requiredRaces: '必要竞态',
    none: '无',
    addToWorkspace: '加入工作区',
  },
  audit: {
    title: '脱敏报告',
    sanitized: '已执行脱敏',
    unverified: '未确认脱敏',
    summary: (total: number, pseudo: boolean) =>
      `共替换 ${total} 处　${pseudo ? '已使用一致化替名' : '未使用一致化替名'}`,
    matchedFields: '命中字段',
    pathsOnlyHint: '仅显示路径和规则',
    noHits: '录制包中没有命中记录。',
    columns: {
      path: '字段路径',
      category: '类型',
      rule: '规则',
      count: '次数',
    },
  },
  codegen: {
    generating: '正在生成…',
    failed: '生成失败',
    modeAria: '生成模式',
    copy: '复制',
    copied: '已复制',
    saveTest: '保存测试',
    saved: '已保存',
    downloadStarted: '已启动下载',
    cancelled: '已取消',
  },
  connection: {
    authExpired: '连接已失效，请从 ReBug 重新打开工作台。',
    badRequest: '请检查复现包格式和输入参数。',
    notFound: '未找到复现包，请刷新工作区。',
    httpError: (status: number) => `引擎请求失败（HTTP ${status}）`,
    noBrowser:
      '无法启动浏览器。请安装 Edge 或 Chrome，或运行 npx playwright install chromium，然后退出并重新打开 Studio。',
    needLaunchLink: '请使用 rebug studio --web 输出的启动链接打开工作台。',
    invalidFileExt: '仅支持 .rebug 或 .min.rebug 文件。',
  },
};

export type Messages = typeof en;

const dictionaries: Record<Locale, Messages> = {
  en,
  'zh-CN': zhCN,
};

export function getMessages(locale: Locale = resolveLocale()): Messages {
  return dictionaries[locale];
}

interface I18nContextValue {
  pref: LanguagePreference;
  locale: Locale;
  systemLocale: Locale;
  setPref: (next: LanguagePreference) => void;
  t: Messages;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export function I18nProvider({ children }: { children: ReactNode }) {
  const [pref, setPrefState] = useState<LanguagePreference>(() => readLanguagePreference());
  const [systemLocale, setSystemLocale] = useState<Locale>(() => detectSystemLocale());

  useEffect(() => {
    const onLanguageChange = () => setSystemLocale(detectSystemLocale());
    window.addEventListener('languagechange', onLanguageChange);
    return () => window.removeEventListener('languagechange', onLanguageChange);
  }, []);

  const locale: Locale = pref === 'system' ? systemLocale : pref;

  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  const setPref = useCallback((next: LanguagePreference) => {
    setPrefState(next);
    try {
      localStorage.setItem(LANGUAGE_STORAGE_KEY, next);
    } catch {
      // Ignore storage write errors in restricted contexts.
    }
  }, []);

  const value = useMemo<I18nContextValue>(
    () => ({
      pref,
      locale,
      systemLocale,
      setPref,
      t: dictionaries[locale],
    }),
    [pref, locale, systemLocale, setPref],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error('useI18n must be used within I18nProvider');
  return ctx;
}
