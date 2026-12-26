import { existsSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { startEngineServer } from './server.js';

function fastDetectInstalledBrowser(): boolean {
  const pwRoot =
    process.env.PLAYWRIGHT_BROWSERS_PATH && process.env.PLAYWRIGHT_BROWSERS_PATH !== '0'
      ? process.env.PLAYWRIGHT_BROWSERS_PATH
      : process.platform === 'win32'
        ? join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'ms-playwright')
        : process.platform === 'darwin'
          ? join(homedir(), 'Library', 'Caches', 'ms-playwright')
          : join(homedir(), '.cache', 'ms-playwright');
  try {
    if (
      existsSync(pwRoot) &&
      readdirSync(pwRoot).some((entry) => entry.startsWith('chromium-'))
    ) {
      return true;
    }
  } catch {
    // Ignore permission or fs errors and check system channels.
  }

  const candidates =
    process.platform === 'win32'
      ? [
          process.env['ProgramFiles(x86)'] &&
            join(process.env['ProgramFiles(x86)'], 'Microsoft/Edge/Application/msedge.exe'),
          process.env.ProgramFiles &&
            join(process.env.ProgramFiles, 'Microsoft/Edge/Application/msedge.exe'),
          process.env.ProgramFiles &&
            join(process.env.ProgramFiles, 'Google/Chrome/Application/chrome.exe'),
          process.env.LOCALAPPDATA &&
            join(process.env.LOCALAPPDATA, 'Google/Chrome/Application/chrome.exe'),
        ]
      : process.platform === 'darwin'
        ? [
            '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
            '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
          ]
        : [
            '/usr/bin/google-chrome',
            '/usr/bin/google-chrome-stable',
            '/usr/bin/chromium',
            '/usr/bin/chromium-browser',
            '/usr/bin/microsoft-edge',
          ];
  return candidates.some((candidate) => Boolean(candidate && existsSync(candidate)));
}

async function detectBrowserAvailable(): Promise<boolean> {
  if (fastDetectInstalledBrowser()) return true;
  const { hasReplayBrowserAvailable } = await import('@rebug/engine');
  return hasReplayBrowserAvailable();
}

const desktop = process.env.REBUG_DESKTOP === '1';
let browserAvailable: boolean | undefined;
if (desktop) {
  // Wait for the desktop host to attach its process guard before checking/spawning browsers.
  process.stdin.once('end', () => process.exit(0));
  const [ready] = await once(process.stdin, 'data');
  if (ready.toString().trim() !== 'start') process.exit(1);
  const [engine, available] = await Promise.all([startEngineServer(), detectBrowserAvailable()]);
  browserAvailable = available;
  process.stdout.write(
    JSON.stringify({ port: engine.port, token: engine.token, browserAvailable }) + '\n',
  );
  const shutdown = () => {
    void engine.close().catch(() => {
      process.exitCode = 1;
    });
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
} else {
  const engine = await startEngineServer();
  process.stdout.write(
    JSON.stringify({ port: engine.port, token: engine.token, browserAvailable }) + '\n',
  );
  const shutdown = () => {
    void engine.close().catch(() => {
      process.exitCode = 1;
    });
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
}
