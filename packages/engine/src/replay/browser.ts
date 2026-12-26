import { existsSync } from 'node:fs';
import { chromium, type Browser, type LaunchOptions } from 'playwright';

export type BrowserChannelPreference = 'auto' | 'chromium' | 'chrome' | 'msedge';

export interface LaunchReplayBrowserOptions {
  headless?: boolean;
  slowMo?: number;
  channel?: BrowserChannelPreference;
  executablePath?: string;
}

export interface LaunchedReplayBrowser {
  browser: Browser;
  channelUsed: string;
}

/**
 * Launches a Playwright Chromium-family browser.
 * In `auto` mode, tries Playwright's bundled Chromium first, then seamlessly falls back
 * to locally installed Edge or Chrome so users don't have to download 200MB before trying ReBug.
 */
export async function launchReplayBrowser(
  options: LaunchReplayBrowserOptions = {},
): Promise<LaunchedReplayBrowser> {
  const baseOpts: LaunchOptions = {
    headless: options.headless ?? true,
    ...(options.slowMo !== undefined ? { slowMo: options.slowMo } : {}),
    ...(options.executablePath ? { executablePath: options.executablePath } : {}),
  };

  if (options.executablePath) {
    const browser = await chromium.launch(baseOpts);
    return { browser, channelUsed: 'custom' };
  }

  const pref = options.channel ?? 'auto';
  if (pref !== 'auto') {
    const launchOpts: LaunchOptions =
      pref === 'chromium' ? baseOpts : { ...baseOpts, channel: pref };
    const browser = await chromium.launch(launchOpts);
    return { browser, channelUsed: pref };
  }

  const attempts: Array<{ label: string; opts: LaunchOptions }> = [
    { label: 'chromium', opts: baseOpts },
    { label: 'msedge', opts: { ...baseOpts, channel: 'msedge' } },
    { label: 'chrome', opts: { ...baseOpts, channel: 'chrome' } },
  ];

  const errors: string[] = [];
  for (const attempt of attempts) {
    try {
      const browser = await chromium.launch(attempt.opts);
      return { browser, channelUsed: attempt.label };
    } catch (err) {
      errors.push(`${attempt.label}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  throw new Error(
    `Failed to launch any Chromium browser (tried chromium, msedge, chrome). ` +
      `Run "npx playwright install chromium" or pass executablePath.\n${errors.join('\n')}`,
  );
}

/**
 * Fast check for whether a Playwright-compatible Chromium/Edge/Chrome browser is available.
 * Avoids spawning a full browser process on cold startup when Playwright's bundled Chromium exists.
 */
export async function hasReplayBrowserAvailable(): Promise<boolean> {
  try {
    const bundled = chromium.executablePath();
    if (bundled && existsSync(bundled)) {
      return true;
    }
  } catch {
    // Fall back to probing system channels below.
  }
  try {
    const { browser } = await launchReplayBrowser({ headless: true });
    await browser.close();
    return true;
  } catch {
    return false;
  }
}
