export {
  normalizeActions,
  remapCausalGraphForNormalizedActions,
  type NormalizedAction,
  type NormalizedActionKind,
} from './normalizer/index.js';

export {
  DEFAULT_IGNORE_QUERY_PARAMS,
  DEFAULT_IGNORE_BODY_FIELDS,
  normalizeRequestUrl,
  RequestMatcher,
  type IncomingRequestLike,
  type RequestMatcherOptions,
} from './network/matcher.js';

export {
  createDeferred,
  BarrierCoordinator,
  type ReplayMode,
  type Deferred,
  type BarrierTraceEvent,
  type BarrierCoordinatorOptions,
  type FulfillPayload,
} from './network/barrier.js';

export {
  launchReplayBrowser,
  hasReplayBrowserAvailable,
  type BrowserChannelPreference,
  type LaunchReplayBrowserOptions,
  type LaunchedReplayBrowser,
} from './replay/browser.js';

export {
  rewriteUrlOrigin,
  rewriteCookiesForTarget,
  buildInitSandboxScript,
  createReplayContext,
  type ReplaySandboxOptions,
  type CreatedReplayContext,
} from './replay/sandbox.js';

export {
  buildLocatorCandidates,
  resolveElementLocator,
  executeNormalizedAction,
  type LocatorStrategy,
  type ResolvedLocatorResult,
  type ResolveLocatorOptions,
  type ExecuteActionOptions,
} from './replay/locator-resolver.js';

export {
  normalizeErrorMessage,
  computeStackFingerprint,
  matchOraclePattern,
  OracleSignalCollector,
  evaluateBugOracle,
  type CapturedPageError,
  type CapturedHttpResponse,
  type OracleEvaluationResult,
  type ExecutionProgressState,
  type CustomOracleEvaluator,
} from './oracle/index.js';

export {
  Replayer,
  type ReplayStreamEvent,
  type ReplayOptions,
  type ReplayResult,
} from './replay/replayer.js';

export {
  ProbePool,
  PlaywrightWorkerPool,
  type ProbePoolOptions,
  type FirstHitResult,
  type ProbePoolStats,
  type PlaywrightWorkerPoolOptions,
} from './minimizer/pool.js';

export {
  splitIntoChunks,
  sliceNetworkAndGraphForActions,
  candidateSliceKey,
  runStage1CheckpointPruning,
  runStage2ActionDdmin,
  type MinimizationProgressEvent,
  type CandidateSlice,
  type CandidateEvaluator,
} from './minimizer/ddmin.js';

export { runStage3EdgeRelaxation } from './minimizer/relax.js';

export {
  Minimizer,
  type MinimizeOptions,
  type MinimizeResult,
} from './minimizer/minimizer.js';

export * from './verify/index.js';
export * from './plugins/index.js';
