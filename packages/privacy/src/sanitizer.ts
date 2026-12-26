import type {
  ActionEvent,
  BugOracle,
  DiagnosticEvent,
  EnvironmentSnapshot,
  NetworkRecord,
  PrivacyReport,
  PrivacyRuleHit,
  RebugBundle,
} from '@rebug/protocol';
import { PseudonymTable, type PrivacyCategory } from './pseudonym.js';
import {
  isValidBankCardLuhn,
  isValidCnIdCard,
  isValidCnMobile,
  isValidEmail,
  isValidJwt,
} from './validators.js';

export interface CustomValueRule {
  name: string;
  category?: PrivacyCategory;
  regex: RegExp;
  validator?: (match: string) => boolean;
  format?: (index: number, match: string) => string;
}

export interface PrivacySanitizerOptions {
  /** Keys (case-insensitive) that should never be masked by key-name rules */
  whitelistKeys?: string[];
  /** Additional sensitive key name regex patterns */
  customKeyPatterns?: Array<RegExp | { pattern: RegExp; category: PrivacyCategory; ruleName?: string }>;
  /** Additional value-level regex rules */
  customValueRules?: CustomValueRule[];
  /** Disable consistency-preserving pseudonymization and replace with static "***" */
  pseudonymize?: boolean;
}

/**
 * Local-only diff preview item for UI confirmation before export.
 * NEVER persisted into .rebug archives.
 */
export interface SanitizePreviewDiff {
  fieldPath: string;
  category: string;
  ruleName: string;
  beforePreview: string;
  afterValue: string;
}

export interface SanitizeBundleResult {
  bundle: RebugBundle;
  report: PrivacyReport;
  previewDiffs: SanitizePreviewDiff[];
}

interface KeyRule {
  pattern: RegExp;
  category: PrivacyCategory;
  ruleName: string;
}

const DEFAULT_SENSITIVE_HEADER_RULES: KeyRule[] = [
  { pattern: /^authorization$/i, category: 'token', ruleName: 'header-authorization' },
  { pattern: /^proxy-authorization$/i, category: 'token', ruleName: 'header-proxy-auth' },
  { pattern: /^x-api-key$/i, category: 'token', ruleName: 'header-api-key' },
  { pattern: /^x-auth-token$/i, category: 'token', ruleName: 'header-auth-token' },
  { pattern: /^x-access-token$/i, category: 'token', ruleName: 'header-access-token' },
  { pattern: /^x-csrf-token$/i, category: 'token', ruleName: 'header-csrf-token' },
  { pattern: /^cookie$/i, category: 'cookie', ruleName: 'header-cookie' },
  { pattern: /^set-cookie$/i, category: 'cookie', ruleName: 'header-set-cookie' },
];

const DEFAULT_SENSITIVE_KEY_RULES: KeyRule[] = [
  { pattern: /(?:^|[_-])(?:pass(?:word|wd)?|pwd)(?:$|[_-])/i, category: 'password', ruleName: 'key-password' },
  { pattern: /(?:access|refresh|auth|id|csrf|session)?[_-]?token$/i, category: 'token', ruleName: 'key-token' },
  { pattern: /(?:api[_-]?key|secret|private[_-]?key|jwt)/i, category: 'secret', ruleName: 'key-secret' },
  { pattern: /(?:phone|mobile|tel(?:ephone)?|cellphone)/i, category: 'phone', ruleName: 'key-phone' },
  { pattern: /(?:id[_-]?card|id[_-]?number|identity[_-]?no|citizen[_-]?id|ssn)/i, category: 'idCard', ruleName: 'key-id-card' },
  { pattern: /(?:bank[_-]?card|card[_-]?no|card[_-]?number|credit[_-]?card)/i, category: 'bankCard', ruleName: 'key-bank-card' },
  { pattern: /(?:^|[_-])e?mail(?:$|[_-]|address)/i, category: 'email', ruleName: 'key-email' },
];

const BUILTIN_VALUE_RULES: CustomValueRule[] = [
  {
    name: 'val-jwt',
    category: 'jwt',
    regex: /\beyJ[A-Za-z0-9_-]{6,}\.eyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\b/g,
    validator: isValidJwt,
  },
  {
    name: 'val-email',
    category: 'email',
    regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g,
    validator: (m) => isValidEmail(m) && !m.endsWith('@rebug.invalid'),
  },
  {
    name: 'val-cn-id-card',
    category: 'idCard',
    regex: /(?<!\d)[1-8]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx](?!\d)/g,
    validator: isValidCnIdCard,
  },
  {
    name: 'val-bank-card',
    category: 'bankCard',
    regex: /(?<!\d)\d{13,19}(?!\d)/g,
    validator: isValidBankCardLuhn,
  },
  {
    name: 'val-cn-mobile',
    category: 'phone',
    regex: /(?<!\d)1[3-9]\d{9}(?!\d)/g,
    validator: isValidCnMobile,
  },
];

function redactMiddleForPreview(value: string): string {
  if (value.length <= 6) return '***';
  return `${value.slice(0, 3)}***${value.slice(-2)}`;
}

function ensureGlobalRegex(regex: RegExp): RegExp {
  const flags = regex.flags.includes('g') ? regex.flags : `${regex.flags}g`;
  return new RegExp(regex.source, flags);
}

/**
 * Local-first three-layer privacy sanitizer with consistency-preserving pseudonymization.
 */
export class PrivacySanitizer {
  private readonly whitelistKeys: Set<string>;
  private readonly keyRules: KeyRule[];
  private readonly valueRules: CustomValueRule[];
  private readonly pseudonymize: boolean;

  constructor(options: PrivacySanitizerOptions = {}) {
    this.whitelistKeys = new Set((options.whitelistKeys ?? []).map((k) => k.toLowerCase()));
    this.pseudonymize = options.pseudonymize ?? true;

    const extraKeyRules: KeyRule[] = (options.customKeyPatterns ?? []).map((entry, idx) => {
      if (entry instanceof RegExp) {
        return { pattern: entry, category: 'secret', ruleName: `custom-key-${idx + 1}` };
      }
      return {
        pattern: entry.pattern,
        category: entry.category,
        ruleName: entry.ruleName ?? `custom-key-${idx + 1}`,
      };
    });

    this.keyRules = [...DEFAULT_SENSITIVE_KEY_RULES, ...extraKeyRules];
    this.valueRules = [
      ...BUILTIN_VALUE_RULES,
      ...(options.customValueRules ?? []).map((r) => ({
        ...r,
        regex: ensureGlobalRegex(r.regex),
      })),
    ];
  }

  sanitizeBundle(input: RebugBundle): SanitizeBundleResult {
    const table = new PseudonymTable();
    const hitMap = new Map<string, PrivacyRuleHit>();
    const hitsByCategory: Record<string, number> = {};
    const previewDiffs: SanitizePreviewDiff[] = [];

    const recordHit = (
      category: string,
      ruleName: string,
      fieldPath: string,
      rawValue: string,
      afterValue: string,
    ) => {
      const hitKey = `${category}\u0000${ruleName}\u0000${fieldPath}`;
      const existing = hitMap.get(hitKey);
      if (existing) {
        existing.count += 1;
      } else {
        hitMap.set(hitKey, { category, ruleName, fieldPath, count: 1 });
      }
      hitsByCategory[category] = (hitsByCategory[category] ?? 0) + 1;
      if (previewDiffs.length < 200) {
        previewDiffs.push({
          fieldPath,
          category,
          ruleName,
          beforePreview: redactMiddleForPreview(rawValue),
          afterValue,
        });
      }
    };

    const replaceValue = (
      category: PrivacyCategory,
      ruleName: string,
      fieldPath: string,
      rawValue: string,
      customFormatter?: (index: number, raw: string) => string,
    ): string => {
      if (!rawValue) return rawValue;
      const replacement = this.pseudonymize
        ? table.getOrCreate(category, rawValue, customFormatter)
        : '***';
      if (replacement !== rawValue) {
        recordHit(category, ruleName, fieldPath, rawValue, replacement);
      }
      return replacement;
    };

    const scanFreeText = (text: string, fieldPath: string): string => {
      let current = text;
      for (const rule of this.valueRules) {
        const regex = ensureGlobalRegex(rule.regex);
        current = current.replace(regex, (match) => {
          if (rule.validator && !rule.validator(match)) {
            return match;
          }
          const category = rule.category ?? 'secret';
          return replaceValue(category, rule.name, fieldPath, match, rule.format);
        });
      }
      return current;
    };

    const matchKeyRule = (key: string): KeyRule | undefined => {
      if (this.whitelistKeys.has(key.toLowerCase())) return undefined;
      return this.keyRules.find((r) => r.pattern.test(key));
    };

    const sanitizeUrl = (rawUrl: string, fieldPath: string): string => {
      try {
        const parsed = new URL(rawUrl);
        let changed = false;
        const nextParams = new URLSearchParams();
        for (const [k, v] of parsed.searchParams.entries()) {
          const keyRule = matchKeyRule(k);
          let nextVal = v;
          if (keyRule && v.length > 0) {
            nextVal = replaceValue(keyRule.category, keyRule.ruleName, `${fieldPath}?${k}`, v);
          } else {
            nextVal = scanFreeText(v, `${fieldPath}?${k}`);
          }
          if (nextVal !== v) changed = true;
          nextParams.append(k, nextVal);
        }
        if (changed) {
          parsed.search = nextParams.toString();
        }
        const nextPathname = scanFreeText(parsed.pathname, `${fieldPath}.pathname`);
        if (nextPathname !== parsed.pathname) {
          parsed.pathname = nextPathname;
        }
        if (parsed.hash) {
          const nextHash = scanFreeText(parsed.hash, `${fieldPath}.hash`);
          if (nextHash !== parsed.hash) {
            parsed.hash = nextHash;
          }
        }
        return parsed.toString();
      } catch {
        return scanFreeText(rawUrl, fieldPath);
      }
    };

    const sanitizeHeaders = (
      headers: Record<string, string> | undefined,
      fieldPath: string,
    ): Record<string, string> | undefined => {
      if (!headers) return undefined;
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(headers)) {
        if (this.whitelistKeys.has(k.toLowerCase())) {
          out[k] = v;
          continue;
        }
        const headerRule = DEFAULT_SENSITIVE_HEADER_RULES.find((r) => r.pattern.test(k));
        if (headerRule) {
          if (headerRule.category === 'cookie') {
            // Preserve cookie key names while pseudonymizing values
            out[k] = v
              .split(';')
              .map((part) => {
                const eqIdx = part.indexOf('=');
                if (eqIdx === -1) return part;
                const ckName = part.slice(0, eqIdx).trim();
                const ckVal = part.slice(eqIdx + 1).trim();
                if (!ckVal) return part;
                const masked = replaceValue('cookie', headerRule.ruleName, `${fieldPath}.${k}[${ckName}]`, ckVal);
                return `${ckName}=${masked}`;
              })
              .join('; ');
          } else {
            out[k] = replaceValue(headerRule.category, headerRule.ruleName, `${fieldPath}.${k}`, v);
          }
        } else {
          out[k] = scanFreeText(v, `${fieldPath}.${k}`);
        }
      }
      return out;
    };

    const sanitizeJsonValue = (val: unknown, fieldPath: string, parentKey?: string): unknown => {
      if (typeof val === 'string') {
        if (parentKey) {
          const keyRule = matchKeyRule(parentKey);
          if (keyRule && val.length > 0) {
            // If value itself is a JWT, keep jwt category
            if (isValidJwt(val)) {
              return replaceValue('jwt', 'val-jwt', fieldPath, val);
            }
            return replaceValue(keyRule.category, keyRule.ruleName, fieldPath, val);
          }
        }
        return scanFreeText(val, fieldPath);
      }
      if (typeof val === 'number' && parentKey) {
        const keyRule = matchKeyRule(parentKey);
        if (keyRule) {
          const strVal = String(val);
          const replaced = replaceValue(keyRule.category, keyRule.ruleName, fieldPath, strVal);
          return /^\d+$/.test(replaced) ? Number(replaced) : replaced;
        }
        return val;
      }
      if (Array.isArray(val)) {
        return val.map((item, idx) => sanitizeJsonValue(item, `${fieldPath}[${idx}]`));
      }
      if (val && typeof val === 'object') {
        const objOut: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
          objOut[k] = sanitizeJsonValue(v, `${fieldPath}.${k}`, k);
        }
        return objOut;
      }
      return val;
    };

    const sanitizeBody = (body: string | undefined, fieldPath: string): string | undefined => {
      if (body === undefined) return undefined;
      const trimmed = body.trim();
      if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
        try {
          const parsed = JSON.parse(body) as unknown;
          const sanitized = sanitizeJsonValue(parsed, fieldPath);
          return JSON.stringify(sanitized);
        } catch {
          // Fall through to free-text scanning if not valid JSON
        }
      }
      // Handle application/x-www-form-urlencoded bodies
      if (!trimmed.includes('\n') && trimmed.includes('=') && !trimmed.includes('<')) {
        const params = new URLSearchParams(body);
        let hasPairs = false;
        let changed = false;
        const nextParams = new URLSearchParams();
        for (const [k, v] of params.entries()) {
          hasPairs = true;
          const keyRule = matchKeyRule(k);
          const nextVal =
            keyRule && v.length > 0
              ? replaceValue(keyRule.category, keyRule.ruleName, `${fieldPath}.${k}`, v)
              : scanFreeText(v, `${fieldPath}.${k}`);
          if (nextVal !== v) changed = true;
          nextParams.append(k, nextVal);
        }
        if (hasPairs && changed) {
          return nextParams.toString();
        }
      }
      return scanFreeText(body, fieldPath);
    };

    const sanitizeStorage = (
      storage: Record<string, string>,
      fieldPath: string,
    ): Record<string, string> => {
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(storage)) {
        const keyRule = matchKeyRule(k);
        if (keyRule && v.length > 0) {
          out[k] = replaceValue(keyRule.category, keyRule.ruleName, `${fieldPath}.${k}`, v);
        } else {
          out[k] = sanitizeBody(v, `${fieldPath}.${k}`) ?? v;
        }
      }
      return out;
    };

    const sanitizeSnapshot = (
      snap: EnvironmentSnapshot,
      fieldPath: string,
    ): EnvironmentSnapshot => ({
      ...snap,
      url: sanitizeUrl(snap.url, `${fieldPath}.url`),
      localStorage: sanitizeStorage(snap.localStorage, `${fieldPath}.localStorage`),
      sessionStorage: sanitizeStorage(snap.sessionStorage, `${fieldPath}.sessionStorage`),
      cookies: snap.cookies.map((ck, idx) => ({
        ...ck,
        value: ck.value
          ? replaceValue('cookie', 'snapshot-cookie', `${fieldPath}.cookies[${idx}].${ck.name}`, ck.value)
          : ck.value,
      })),
    });

    const sanitizeAction = (act: ActionEvent, idx: number): ActionEvent => {
      const base = `actions[${idx}]`;
      let nextValue = act.value;
      if (nextValue !== undefined && nextValue.length > 0) {
        // Check if locator hint indicates sensitive input (e.g. name/testId/placeholder mentions password/phone)
        const hint = [
          act.locator?.testId,
          act.locator?.id,
          act.locator?.label,
          act.locator?.placeholder,
          act.locator?.cssSelector,
        ]
          .filter(Boolean)
          .join(' ');
        if (/password|passwd|pwd|密码/i.test(hint)) {
          nextValue = replaceValue('password', 'input-password-hint', `${base}.value`, nextValue);
        } else {
          nextValue = scanFreeText(nextValue, `${base}.value`);
        }
      }

      const nextLocator = act.locator
        ? {
            ...act.locator,
            ...(act.locator.text !== undefined
              ? { text: scanFreeText(act.locator.text, `${base}.locator.text`) }
              : {}),
          }
        : undefined;

      return {
        ...act,
        url: sanitizeUrl(act.url, `${base}.url`),
        ...(nextValue !== undefined ? { value: nextValue } : {}),
        ...(nextLocator !== undefined ? { locator: nextLocator } : {}),
      };
    };

    const sanitizeNetworkRecord = (rec: NetworkRecord, idx: number): NetworkRecord => {
      const base = `network[${idx}]`;
      const requestHeaders = sanitizeHeaders(rec.requestHeaders, `${base}.requestHeaders`) ?? {};
      const responseHeaders = sanitizeHeaders(rec.responseHeaders, `${base}.responseHeaders`);
      const requestBody = sanitizeBody(rec.requestBody, `${base}.requestBody`);
      const responseBody = sanitizeBody(rec.responseBody, `${base}.responseBody`);

      return {
        ...rec,
        url: sanitizeUrl(rec.url, `${base}.url`),
        requestHeaders,
        ...(responseHeaders !== undefined ? { responseHeaders } : {}),
        ...(requestBody !== undefined ? { requestBody } : {}),
        ...(responseBody !== undefined ? { responseBody } : {}),
      };
    };

    const sanitizeDiagnostic = (diag: DiagnosticEvent, idx: number): DiagnosticEvent => {
      const base = `diagnostics[${idx}]`;
      return {
        ...diag,
        message: scanFreeText(diag.message, `${base}.message`),
        ...(diag.stack !== undefined ? { stack: scanFreeText(diag.stack, `${base}.stack`) } : {}),
        ...(diag.sourceUrl !== undefined
          ? { sourceUrl: sanitizeUrl(diag.sourceUrl, `${base}.sourceUrl`) }
          : {}),
      };
    };

    const sanitizeOracle = (oracle: BugOracle): BugOracle => {
      if (oracle.kind === 'dom-state') {
        return {
          ...oracle,
          expectedBadValue: scanFreeText(oracle.expectedBadValue, 'oracle.expectedBadValue'),
        };
      }
      if (oracle.kind === 'js-error') {
        return {
          ...oracle,
          messagePattern: scanFreeText(oracle.messagePattern, 'oracle.messagePattern'),
        };
      }
      if (oracle.kind === 'console-error') {
        return {
          ...oracle,
          pattern: scanFreeText(oracle.pattern, 'oracle.pattern'),
        };
      }
      return oracle;
    };

    const title = input.manifest.title === undefined
      ? undefined
      : scanFreeText(input.manifest.title, 'manifest.title');
    const sanitizedSnapshot = sanitizeSnapshot(input.snapshot, 'snapshot');
    const sanitizedCheckpoints = input.checkpoints.map((cp, idx) =>
      sanitizeSnapshot(cp, `checkpoints[${idx}]`),
    );
    const sanitizedActions = input.actions.map((act, idx) => sanitizeAction(act, idx));
    const sanitizedNetwork = input.network.map((rec, idx) => sanitizeNetworkRecord(rec, idx));
    const sanitizedDiagnostics = input.diagnostics.map((d, idx) => sanitizeDiagnostic(d, idx));
    const sanitizedOracle = sanitizeOracle(input.oracle);

    const hits = Array.from(hitMap.values());
    const totalReplacements = hits.reduce((sum, h) => sum + h.count, 0);

    const report: PrivacyReport = {
      sanitized: true,
      pseudonymized: this.pseudonymize,
      totalReplacements,
      hitsByCategory,
      hits,
    };

    const sanitizedBundle: RebugBundle = {
      ...input,
      manifest: {
        ...input.manifest,
        ...(title !== undefined ? { title } : {}),
        sanitized: true,
      },
      snapshot: sanitizedSnapshot,
      checkpoints: sanitizedCheckpoints,
      actions: sanitizedActions,
      network: sanitizedNetwork,
      diagnostics: sanitizedDiagnostics,
      oracle: sanitizedOracle,
      privacyReport: report,
      blobs: { ...input.blobs },
      screenshots: { ...input.screenshots },
    };

    return { bundle: sanitizedBundle, report, previewDiffs };
  }
}
