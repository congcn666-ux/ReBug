import { z } from 'zod';
import { REBUG_SCHEMA_VERSION, isCompatibleSchemaVersion } from './version.js';

export const SchemaVersionSchema = z
  .string()
  .regex(/^\d+\.\d+\.\d+$/, 'schemaVersion must follow major.minor.patch semver format');

/** Global monotonic logical clock fields shared across events */
export const TimedRecordSchema = z.object({
  id: z.string().min(1),
  seq: z.number().int().nonnegative(),
  perfTime: z.number().finite().nonnegative(),
  wallTime: z.number().int().nonnegative(),
});
export type TimedRecord = z.infer<typeof TimedRecordSchema>;

/** Bounding box for element fallback/visual highlighting */
export const BoundingBoxSchema = z.object({
  x: z.number().finite(),
  y: z.number().finite(),
  width: z.number().finite().nonnegative(),
  height: z.number().finite().nonnegative(),
});
export type BoundingBox = z.infer<typeof BoundingBoxSchema>;

/** Multi-strategy ranked locator bundle */
export const LocatorBundleSchema = z.object({
  tagName: z.string().min(1),
  testId: z.string().min(1).optional(),
  role: z
    .object({
      role: z.string().min(1),
      name: z.string().optional(),
    })
    .optional(),
  label: z.string().min(1).optional(),
  placeholder: z.string().min(1).optional(),
  text: z.string().max(128).optional(),
  id: z.string().min(1).optional(),
  cssSelector: z.string().min(1),
  xpath: z.string().min(1),
  boundingBox: BoundingBoxSchema.optional(),
});
export type LocatorBundle = z.infer<typeof LocatorBundleSchema>;

/** User interaction and navigation events */
export const ActionTypeSchema = z.enum([
  'navigate',
  'click',
  'dblclick',
  'input',
  'change',
  'keydown',
  'submit',
  'select',
  'scroll',
]);
export type ActionType = z.infer<typeof ActionTypeSchema>;

export const ModifierKeySchema = z.enum(['Control', 'Shift', 'Alt', 'Meta']);
export type ModifierKey = z.infer<typeof ModifierKeySchema>;

export const ActionEventSchema = TimedRecordSchema.extend({
  type: ActionTypeSchema,
  url: z.string().min(1),
  locator: LocatorBundleSchema.optional(),
  value: z.string().optional(),
  modifiers: z.array(ModifierKeySchema).optional(),
  scrollPos: z
    .object({
      x: z.number().finite(),
      y: z.number().finite(),
    })
    .optional(),
  checkpointId: z.string().min(1).optional(),
  isSyntheticGroup: z.boolean().optional(),
  lowPriority: z.boolean().optional(),
});
export type ActionEvent = z.infer<typeof ActionEventSchema>;

/** Network request & response with logical timing anchors */
export const NetworkRecordSchema = z
  .object({
    id: z.string().min(1),
    url: z.string().min(1),
    method: z.string().min(1),
    resourceType: z.enum(['fetch', 'xhr']),
    requestHeaders: z.record(z.string(), z.string()),
    requestBody: z.string().optional(),
    responseStatus: z.number().int().min(0).max(599).optional(),
    responseHeaders: z.record(z.string(), z.string()).optional(),
    responseBody: z.string().optional(),
    truncated: z.boolean().optional(),
    errorText: z.string().optional(),
    startSeq: z.number().int().nonnegative(),
    endSeq: z.number().int().nonnegative(),
    startPerfTime: z.number().finite().nonnegative(),
    endPerfTime: z.number().finite().nonnegative(),
    durationMs: z.number().finite().nonnegative(),
    triggeredByActionId: z.string().min(1).optional(),
  })
  .refine((r) => r.endSeq >= r.startSeq, {
    message: 'endSeq must be greater than or equal to startSeq',
    path: ['endSeq'],
  })
  .refine((r) => r.endPerfTime >= r.startPerfTime, {
    message: 'endPerfTime must be greater than or equal to startPerfTime',
    path: ['endPerfTime'],
  });
export type NetworkRecord = z.infer<typeof NetworkRecordSchema>;

/** Runtime diagnostics (JS errors, rejections, console errors/warnings) */
export const DiagnosticKindSchema = z.enum([
  'js-error',
  'unhandled-rejection',
  'console-error',
  'console-warn',
]);
export type DiagnosticKind = z.infer<typeof DiagnosticKindSchema>;

export const DiagnosticEventSchema = TimedRecordSchema.extend({
  kind: DiagnosticKindSchema,
  message: z.string(),
  stack: z.string().optional(),
  sourceUrl: z.string().optional(),
  lineNumber: z.number().int().nonnegative().optional(),
  columnNumber: z.number().int().nonnegative().optional(),
});
export type DiagnosticEvent = z.infer<typeof DiagnosticEventSchema>;

/** Causal dependency & race condition ordering graph */
export const ActionTriggerEdgeSchema = z.object({
  actionId: z.string().min(1),
  requestId: z.string().min(1),
});
export type ActionTriggerEdge = z.infer<typeof ActionTriggerEdgeSchema>;

export const ResponseOrderEdgeSchema = z.object({
  beforeRequestId: z.string().min(1),
  afterRequestId: z.string().min(1),
  isInversion: z.boolean(),
  overlapMs: z.number().finite().nonnegative(),
  required: z.boolean().optional(),
});
export type ResponseOrderEdge = z.infer<typeof ResponseOrderEdgeSchema>;

export const ResponseBeforeActionEdgeSchema = z.object({
  requestId: z.string().min(1),
  actionId: z.string().min(1),
});
export type ResponseBeforeActionEdge = z.infer<typeof ResponseBeforeActionEdgeSchema>;

export const CausalGraphSchema = z.object({
  actionTriggers: z.array(ActionTriggerEdgeSchema),
  responseOrderEdges: z.array(ResponseOrderEdgeSchema),
  responseBeforeAction: z.array(ResponseBeforeActionEdgeSchema),
});
export type CausalGraph = z.infer<typeof CausalGraphSchema>;

/** Cookie & Environment Snapshot (Checkpoints) */
export const CookieRecordSchema = z.object({
  name: z.string().min(1),
  value: z.string(),
  domain: z.string().min(1),
  path: z.string().min(1),
  httpOnly: z.boolean().optional(),
  secure: z.boolean().optional(),
  sameSite: z.enum(['Strict', 'Lax', 'None']).optional(),
});
export type CookieRecord = z.infer<typeof CookieRecordSchema>;

export const EnvironmentSnapshotSchema = z.object({
  id: z.string().min(1),
  baseSeq: z.number().int().nonnegative(),
  url: z.string().min(1),
  viewport: z.object({
    width: z.number().int().positive(),
    height: z.number().int().positive(),
  }),
  userAgent: z.string(),
  locale: z.string().min(1),
  timezone: z.string().min(1),
  localStorage: z.record(z.string(), z.string()),
  sessionStorage: z.record(z.string(), z.string()),
  cookies: z.array(CookieRecordSchema),
  initialClock: z.number().int().nonnegative().optional(),
});
export type EnvironmentSnapshot = z.infer<typeof EnvironmentSnapshotSchema>;

/** Five built-in Bug Oracle kinds */
export const JsErrorOracleSchema = z.object({
  kind: z.literal('js-error'),
  messagePattern: z.string().min(1),
  stackFingerprint: z.string().min(1).optional(),
});

export const ConsoleErrorOracleSchema = z.object({
  kind: z.literal('console-error'),
  pattern: z.string().min(1),
});

export const HttpErrorOracleSchema = z.object({
  kind: z.literal('http-error'),
  urlPattern: z.string().min(1),
  statusCodes: z.array(z.number().int().min(100).max(599)).min(1),
});

export const DomStateOracleSchema = z.object({
  kind: z.literal('dom-state'),
  locator: LocatorBundleSchema,
  matcher: z.enum(['contains-text', 'equals-text', 'exists', 'not-exists', 'attribute-equals']),
  expectedBadValue: z.string(),
  attributeName: z.string().min(1).optional(),
});

export const CustomScriptOracleSchema = z.object({
  kind: z.literal('custom-script'),
  predicateSource: z.string().min(1),
});

export const BugOracleSchema = z.discriminatedUnion('kind', [
  JsErrorOracleSchema,
  ConsoleErrorOracleSchema,
  HttpErrorOracleSchema,
  DomStateOracleSchema,
  CustomScriptOracleSchema,
]);
export type BugOracle = z.infer<typeof BugOracleSchema>;

/** Three-state Oracle outcome */
export const OracleStatusSchema = z.enum(['REPRODUCED', 'NOT_REPRODUCED', 'INVALID']);
export type OracleStatus = z.infer<typeof OracleStatusSchema>;

/** Privacy sanitization audit report (NEVER contains raw plaintext secrets) */
export const PrivacyRuleHitSchema = z.object({
  category: z.string().min(1),
  ruleName: z.string().min(1),
  fieldPath: z.string().min(1),
  count: z.number().int().positive(),
});
export type PrivacyRuleHit = z.infer<typeof PrivacyRuleHitSchema>;

export const PrivacyReportSchema = z.object({
  sanitized: z.boolean(),
  pseudonymized: z.boolean(),
  totalReplacements: z.number().int().nonnegative(),
  hitsByCategory: z.record(z.string(), z.number().int().nonnegative()),
  hits: z.array(PrivacyRuleHitSchema),
  ruleSetHash: z.string().min(1).optional(),
});
export type PrivacyReport = z.infer<typeof PrivacyReportSchema>;

/** Minimization metadata stored on .min.rebug manifests */
export const MinimizationMetadataSchema = z.object({
  originalActionCount: z.number().int().nonnegative(),
  minimizedActionCount: z.number().int().nonnegative(),
  originalNetworkCount: z.number().int().nonnegative(),
  minimizedNetworkCount: z.number().int().nonnegative(),
  requiredRaceEdges: z.number().int().nonnegative(),
  probesUsed: z.number().int().nonnegative(),
  elapsedMs: z.number().finite().nonnegative(),
  minimizedAt: z.string().datetime(),
});
export type MinimizationMetadata = z.infer<typeof MinimizationMetadataSchema>;

/** Top-level manifest.json inside .rebug ZIP */
export const BundleManifestSchema = z.object({
  schemaVersion: SchemaVersionSchema,
  bundleId: z.string().min(1),
  title: z.string().optional(),
  createdAt: z.string().datetime(),
  capturedBy: z.enum(['extension', 'sdk', 'cli', 'minimizer']),
  toolVersion: z.string().min(1),
  siteOrigin: z.string().min(1),
  actionCount: z.number().int().nonnegative(),
  networkCount: z.number().int().nonnegative(),
  diagnosticCount: z.number().int().nonnegative(),
  inversionCount: z.number().int().nonnegative(),
  sanitized: z.boolean(),
  warnings: z.array(z.string()).default([]),
  minimization: MinimizationMetadataSchema.optional(),
});
export type BundleManifest = z.infer<typeof BundleManifestSchema>;

/** Complete in-memory .rebug bundle */
export const RebugBundleSchema = z.object({
  manifest: BundleManifestSchema,
  snapshot: EnvironmentSnapshotSchema,
  checkpoints: z.array(EnvironmentSnapshotSchema),
  actions: z.array(ActionEventSchema),
  network: z.array(NetworkRecordSchema),
  diagnostics: z.array(DiagnosticEventSchema),
  causalGraph: CausalGraphSchema,
  oracle: BugOracleSchema,
  privacyReport: PrivacyReportSchema,
  blobs: z.record(z.string(), z.string()).default({}),
  screenshots: z
    .record(
      z.string(),
      z.custom<Uint8Array>((val) => val instanceof Uint8Array, 'Expected Uint8Array'),
    )
    .default({}),
});
export type RebugBundle = z.infer<typeof RebugBundleSchema>;

/** Pure filesystem workspace index (~/.rebug/index.json) */
export const WorkspaceBundleEntrySchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  filePath: z.string().min(1),
  addedAt: z.string().datetime(),
  siteOrigin: z.string().min(1),
  oracleKind: z.enum(['js-error', 'console-error', 'http-error', 'dom-state', 'custom-script']),
  actionCount: z.number().int().nonnegative(),
  raceEdgeCount: z.number().int().nonnegative(),
  minimizedPath: z.string().min(1).optional(),
  lastVerifyStatus: z.enum(['fixed', 'still-failing', 'unverified']).default('unverified'),
  lastRunAt: z.string().datetime().optional(),
});
export type WorkspaceBundleEntry = z.infer<typeof WorkspaceBundleEntrySchema>;

export const WorkspaceIndexSchema = z.object({
  version: z.literal(1),
  bundles: z.array(WorkspaceBundleEntrySchema),
});
export type WorkspaceIndex = z.infer<typeof WorkspaceIndexSchema>;

export function validateBundleManifest(input: unknown): BundleManifest {
  const manifest = BundleManifestSchema.parse(input);
  if (!isCompatibleSchemaVersion(manifest.schemaVersion, REBUG_SCHEMA_VERSION)) {
    throw new Error(
      `Incompatible .rebug schemaVersion "${manifest.schemaVersion}" (supported: ${REBUG_SCHEMA_VERSION})`,
    );
  }
  return manifest;
}
