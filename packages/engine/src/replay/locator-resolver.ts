import type { Locator, Page } from 'playwright';
import type { LocatorBundle } from '@rebug/protocol';
import type { NormalizedAction } from '../normalizer/index.js';
import { rewriteUrlOrigin } from './sandbox.js';

export type LocatorStrategy =
  | 'testId'
  | 'role'
  | 'label'
  | 'placeholder'
  | 'id'
  | 'css'
  | 'xpath'
  | 'text';

export interface ResolvedLocatorResult {
  locator: Locator;
  strategy: LocatorStrategy;
  description: string;
}

export interface ResolveLocatorOptions {
  /** Quick probe timeout per candidate strategy (ms). Default: 400 */
  probeTimeoutMs?: number;
  /** Final fallback wait timeout if fast probes miss (ms). Default: 5000 */
  finalTimeoutMs?: number;
  /** Whether element must be visible vs merely attached. Default: 'visible' */
  state?: 'visible' | 'attached';
}

export interface ExecuteActionOptions extends ResolveLocatorOptions {
  targetBaseUrl?: string;
}

interface LocatorCandidate {
  strategy: LocatorStrategy;
  description: string;
  create: (page: Page) => Locator;
}

function escapeCssId(id: string): string {
  return id.replace(/([^\w-])/g, '\\$1');
}

export function buildLocatorCandidates(bundle: LocatorBundle): LocatorCandidate[] {
  const candidates: LocatorCandidate[] = [];

  if (bundle.testId) {
    const tid = bundle.testId;
    candidates.push({
      strategy: 'testId',
      description: `getByTestId(${JSON.stringify(tid)})`,
      create: (page) =>
        page.locator(
          `[data-testid="${tid.replace(/"/g, '\\"')}"], [data-test-id="${tid.replace(/"/g, '\\"')}"], [data-cy="${tid.replace(/"/g, '\\"')}"], [data-test="${tid.replace(/"/g, '\\"')}"]`,
        ),
    });
  }

  if (bundle.role && bundle.role.name) {
    const role = bundle.role.role as Parameters<Page['getByRole']>[0];
    const name = bundle.role.name;
    candidates.push({
      strategy: 'role',
      description: `getByRole(${JSON.stringify(role)}, { name: ${JSON.stringify(name)} })`,
      create: (page) => page.getByRole(role, { name, exact: false }),
    });
  }

  if (bundle.label) {
    const label = bundle.label;
    candidates.push({
      strategy: 'label',
      description: `getByLabel(${JSON.stringify(label)})`,
      create: (page) => page.getByLabel(label, { exact: false }),
    });
  }

  if (bundle.placeholder) {
    const ph = bundle.placeholder;
    candidates.push({
      strategy: 'placeholder',
      description: `getByPlaceholder(${JSON.stringify(ph)})`,
      create: (page) => page.getByPlaceholder(ph, { exact: false }),
    });
  }

  if (bundle.id) {
    const id = bundle.id;
    candidates.push({
      strategy: 'id',
      description: `locator("#${id}")`,
      create: (page) => page.locator(`#${escapeCssId(id)}`),
    });
  }

  if (bundle.cssSelector) {
    const css = bundle.cssSelector;
    candidates.push({
      strategy: 'css',
      description: `locator(${JSON.stringify(css)})`,
      create: (page) => page.locator(css),
    });
  }

  if (bundle.xpath) {
    const xp = bundle.xpath;
    candidates.push({
      strategy: 'xpath',
      description: `locator("xpath=${xp}")`,
      create: (page) => page.locator(`xpath=${xp}`),
    });
  }

  if (bundle.text) {
    const txt = bundle.text;
    candidates.push({
      strategy: 'text',
      description: `getByText(${JSON.stringify(txt)})`,
      create: (page) => page.getByText(txt, { exact: false }),
    });
  }

  return candidates;
}

/**
 * Resolves a Playwright Locator using multi-strategy ranked fallback.
 * Returns the first strategy that matches a visible/attached element and records
 * which strategy succeeded for downstream Codegen optimization.
 */
export async function resolveElementLocator(
  page: Page,
  bundle: LocatorBundle,
  options: ResolveLocatorOptions = {},
): Promise<ResolvedLocatorResult> {
  const probeTimeoutMs = options.probeTimeoutMs ?? 400;
  const finalTimeoutMs = options.finalTimeoutMs ?? 5000;
  const state = options.state ?? 'visible';

  const candidates = buildLocatorCandidates(bundle);
  if (candidates.length === 0) {
    throw new Error(`LocatorBundle has no usable selector candidates (tag=${bundle.tagName})`);
  }

  // Pass 1: Quick ranked probe across all candidate strategies
  for (const cand of candidates) {
    const loc = cand.create(page).first();
    try {
      await loc.waitFor({ state, timeout: probeTimeoutMs });
      return { locator: loc, strategy: cand.strategy, description: cand.description };
    } catch {
      // Fall through to next ranked strategy
    }
  }

  // Pass 2: Full timeout wait on top-priority candidate (handles async rendering)
  const primary = candidates[0]!;
  const primaryLoc = primary.create(page).first();
  try {
    await primaryLoc.waitFor({ state, timeout: finalTimeoutMs });
    return { locator: primaryLoc, strategy: primary.strategy, description: primary.description };
  } catch {
    // Pass 3: Final attempt on CSS selector if different from primary
    const cssCand = candidates.find((c) => c.strategy === 'css' && c !== primary);
    if (cssCand) {
      const cssLoc = cssCand.create(page).first();
      await cssLoc.waitFor({ state, timeout: Math.min(1500, finalTimeoutMs) });
      return { locator: cssLoc, strategy: cssCand.strategy, description: cssCand.description };
    }
    throw new Error(
      `Element locator timeout after ${finalTimeoutMs}ms: tried ${candidates
        .map((c) => `${c.strategy}(${c.description})`)
        .join(' -> ')}`,
    );
  }
}

/**
 * Executes a single NormalizedAction on a Playwright Page using ranked locator fallback.
 */
export async function executeNormalizedAction(
  page: Page,
  action: NormalizedAction,
  options: ExecuteActionOptions = {},
): Promise<{ strategy?: LocatorStrategy; description?: string }> {
  const actionTimeout = options.finalTimeoutMs ?? 5000;

  if (action.kind === 'navigate') {
    const targetUrl = rewriteUrlOrigin(action.url, options.targetBaseUrl);
    if (page.url() !== targetUrl) {
      await page.goto(targetUrl, { waitUntil: 'domcontentloaded', timeout: Math.max(actionTimeout, 10_000) });
    }
    return {};
  }

  if (action.kind === 'scroll') {
    if (action.scrollPos) {
      const { x, y } = action.scrollPos;
      await page.evaluate(
        ([sx, sy]) => {
          window.scrollTo(sx, sy);
        },
        [x, y] as const,
      );
    }
    return {};
  }

  if (!action.locator) {
    if (action.kind === 'keydown' && action.value) {
      await page.keyboard.press(action.value);
      return {};
    }
    throw new Error(`Missing locator for ${action.kind} action ${action.id}`);
  }

  const resolved = await resolveElementLocator(page, action.locator, options);

  switch (action.kind) {
    case 'click':
      await resolved.locator.click({
        timeout: actionTimeout,
        ...(action.modifiers ? { modifiers: action.modifiers } : {}),
      });
      break;
    case 'dblclick':
      await resolved.locator.dblclick({
        timeout: actionTimeout,
        ...(action.modifiers ? { modifiers: action.modifiers } : {}),
      });
      break;
    case 'fill':
      await resolved.locator.fill(action.value ?? '', { timeout: actionTimeout });
      break;
    case 'check': {
      const shouldCheck = action.value !== 'false';
      if (shouldCheck) {
        await resolved.locator.check({ timeout: actionTimeout });
      } else {
        await resolved.locator.uncheck({ timeout: actionTimeout });
      }
      break;
    }
    case 'select':
      await resolved.locator.selectOption(action.value ?? '', { timeout: actionTimeout });
      break;
    case 'keydown':
      if (action.value) {
        await resolved.locator.press(action.value, { timeout: actionTimeout });
      }
      break;
    case 'submit': {
      // Prefer clicking submit button inside form, otherwise dispatch submit
      const submitBtn = resolved.locator.locator('button[type="submit"], input[type="submit"]').first();
      if ((await submitBtn.count()) > 0) {
        await submitBtn.click({ timeout: actionTimeout });
      } else {
        await resolved.locator.evaluate((el) => {
          if (el instanceof HTMLFormElement) el.requestSubmit();
        });
      }
      break;
    }
  }

  return { strategy: resolved.strategy, description: resolved.description };
}
