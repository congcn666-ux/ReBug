import { readFile, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createJiti } from 'jiti';
import { PrivacySanitizer, type PrivacySanitizerOptions } from '@rebug/privacy';
import type { RebugBundle } from '@rebug/protocol';
import type { ReplayMode } from '../network/barrier.js';
import { RequestMatcher, type RequestMatcherOptions } from '../network/matcher.js';
import type { CustomOracleEvaluator } from '../oracle/index.js';

export interface PrivacyRulePlugin {
  kind: 'privacy';
  name: string;
  rules: Pick<PrivacySanitizerOptions, 'customKeyPatterns' | 'customValueRules'>;
}
export interface RequestMatcherPlugin {
  kind: 'matcher';
  name: string;
  normalizeUrl: (url: string) => string;
}
export interface OraclePlugin {
  kind: 'oracle';
  name: string;
  /** Return null to let the next plugin or built-in oracle evaluate. */
  evaluate: CustomOracleEvaluator;
}
export interface CodegenHookPlugin {
  kind: 'codegen';
  name: string;
  transform: (source: string, bundle: Readonly<RebugBundle>) => string | Promise<string>;
}

export type ReBugPlugin =
  PrivacyRulePlugin | RequestMatcherPlugin | OraclePlugin | CodegenHookPlugin;
export interface ReBugConfig {
  replay?: Pick<RequestMatcherOptions, 'ignoreQueryParams' | 'ignoreBodyFields'> & {
    defaultMode?: ReplayMode;
    concurrency?: number;
  };
  privacy?: PrivacySanitizerOptions;
  plugins?: ReBugPlugin[];
}

export function defineConfig(config: ReBugConfig): ReBugConfig {
  if (!config || typeof config !== 'object' || Array.isArray(config))
    throw new Error('Invalid ReBug config');
  const replay = config.replay;
  if (replay?.defaultMode !== undefined && !['mock', 'live'].includes(replay.defaultMode))
    throw new Error('Invalid replay.defaultMode');
  if (
    replay?.concurrency !== undefined &&
    (!Number.isSafeInteger(replay.concurrency) || replay.concurrency < 1)
  )
    throw new Error('Invalid replay.concurrency');
  if (config.plugins !== undefined && !Array.isArray(config.plugins))
    throw new Error('Expected plugins array');
  const names = new Set<string>();
  for (const plugin of config.plugins ?? []) {
    if (!plugin?.name || names.has(plugin.name))
      throw new Error('Missing or duplicate plugin name');
    names.add(plugin.name);
    if (plugin.kind === 'privacy' && plugin.rules) continue;
    if (plugin.kind === 'matcher' && typeof plugin.normalizeUrl === 'function') continue;
    if (plugin.kind === 'oracle' && typeof plugin.evaluate === 'function') continue;
    if (plugin.kind === 'codegen' && typeof plugin.transform === 'function') continue;
    throw new Error('Invalid plugin: ' + plugin.name);
  }
  return config;
}

/** Only load executable configuration from the caller's trusted project, never from a bundle. */
export async function loadConfig(directory = process.cwd()): Promise<ReBugConfig> {
  for (const ext of ['ts', 'mjs', 'json']) {
    const file = resolve(directory, 'rebug.config.' + ext);
    try {
      if (!(await stat(file)).isFile()) continue;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      throw error;
    }
    if (ext === 'json') {
      const config: ReBugConfig = JSON.parse(await readFile(file, 'utf8'));
      if (config?.privacy?.customKeyPatterns) {
        config.privacy.customKeyPatterns = config.privacy.customKeyPatterns.map((pattern) => {
          if (typeof pattern !== 'string') throw new Error('JSON key patterns must be strings');
          return new RegExp(pattern, 'i');
        });
      }
      if (config?.privacy?.customValueRules) {
        for (const rule of config.privacy.customValueRules) {
          if (typeof rule.regex !== 'string') throw new Error('JSON rule regex must be a string');
          rule.regex = new RegExp(rule.regex, 'g');
        }
      }
      return defineConfig(config);
    }
    const loader = createJiti(import.meta.url, { moduleCache: false });
    return defineConfig(await loader.import<ReBugConfig>(file, { default: true }));
  }
  return {};
}

export class PluginHost {
  readonly config: ReBugConfig;
  readonly matcherOptions: RequestMatcherOptions;
  readonly pluginOracleEvaluators: CustomOracleEvaluator[] = [];
  private readonly hooks: CodegenHookPlugin[] = [];
  private readonly privacy: PrivacySanitizerOptions;

  constructor(config: ReBugConfig = {}) {
    this.config = defineConfig(config);
    const keys = [...(config.privacy?.customKeyPatterns ?? [])];
    const values = [...(config.privacy?.customValueRules ?? [])];
    const matchers: RequestMatcherPlugin[] = [];
    for (const plugin of config.plugins ?? []) {
      switch (plugin.kind) {
        case 'privacy':
          keys.push(...(plugin.rules.customKeyPatterns ?? []));
          values.push(...(plugin.rules.customValueRules ?? []));
          break;
        case 'matcher':
          matchers.push(plugin);
          break;
        case 'oracle':
          this.pluginOracleEvaluators.push(plugin.evaluate.bind(plugin));
          break;
        case 'codegen':
          this.hooks.push(plugin);
          break;
      }
    }
    this.privacy = { ...config.privacy, customKeyPatterns: keys, customValueRules: values };
    this.matcherOptions = {
      ignoreQueryParams: config.replay?.ignoreQueryParams,
      ignoreBodyFields: config.replay?.ignoreBodyFields,
      customNormalizeUrl: (url) =>
        matchers.reduce((value, plugin) => plugin.normalizeUrl(value), url),
    };
  }

  replayOptions() {
    return {
      mode: this.config.replay?.defaultMode,
      matcherOptions: this.matcherOptions,
      pluginOracleEvaluators: this.pluginOracleEvaluators,
    };
  }

  createMatcher(network: RebugBundle['network']) {
    return new RequestMatcher(network, this.matcherOptions);
  }

  createSanitizer() {
    return new PrivacySanitizer(this.privacy);
  }

  async transformCode(source: string, bundle: RebugBundle) {
    for (const hook of this.hooks) source = await hook.transform(source, bundle);
    return source;
  }
}
