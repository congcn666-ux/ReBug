import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import pc from 'picocolors';
import { Replayer, PluginHost, loadConfig, type BrowserChannelPreference, type ReplayMode } from '@rebug/engine';

export interface ReplayCommandOptions {
  target?: string;
  mode?: ReplayMode;
  headed?: boolean;
  slowMo?: number;
  channel?: BrowserChannelPreference;
  trace?: string;
  screenshot?: string;
  json?: boolean;
}

export async function runReplayCommand(
  bundlePath: string,
  options: ReplayCommandOptions = {},
  writeOut: (text: string) => void = (t) => process.stdout.write(`${t}\n`),
) {
  const absPath = resolve(bundlePath);
  const bytes = new Uint8Array(await readFile(absPath));
  const replayer = new Replayer();
  const plugins = new PluginHost(await loadConfig());
  const mode = options.mode ?? plugins.config.replay?.defaultMode ?? 'mock';

  if (!options.json) {
    writeOut(
      `${pc.bold(pc.cyan('ReBug Replay'))} ${pc.dim(absPath)} [${mode.toUpperCase()}]${
        options.target ? ` -> ${options.target}` : ''
      }`,
    );
  }

  const result = await replayer.replayArchive(bytes, {
    ...plugins.replayOptions(),
    mode,
    targetBaseUrl: options.target,
    headless: !options.headed,
    slowMo: options.slowMo,
    channel: options.channel ?? 'auto',
    tracePath: options.trace ? resolve(options.trace) : undefined,
    screenshotPath: options.screenshot ? resolve(options.screenshot) : undefined,
    onEvent: options.json
      ? undefined
      : (evt) => {
          if (evt.type === 'action-done') {
            writeOut(
              `  ${pc.dim(`[${evt.index + 1}/${evt.total}]`)} ${evt.actionId}${
                evt.strategy ? pc.dim(` (${evt.strategy})`) : ''
              }`,
            );
          } else if (evt.type === 'barrier' && evt.event.type === 'request-fulfilled') {
            writeOut(`  ${pc.blue('⇄')} fulfilled ${evt.event.requestId}`);
          } else if (evt.type === 'action-error') {
            writeOut(`  ${pc.red('✗')} action ${evt.actionId} failed: ${evt.error}`);
          }
        },
  });

  if (options.json) {
    const jsonOut = {
      status: result.status,
      reason: result.reason,
      matchedEvidence: result.matchedEvidence,
      elapsedMs: result.elapsedMs,
      actionsExecuted: result.actionsExecuted,
      actionsTotal: result.actionsTotal,
      deliveryOrder: result.deliveryOrder,
      barrierWarnings: result.barrierWarnings,
      screenshotPath: result.screenshotPath,
      tracePath: result.tracePath,
    };
    writeOut(JSON.stringify(jsonOut, null, 2));
    return result;
  }

  const statusBadge =
    result.status === 'REPRODUCED'
      ? pc.bgRed(pc.white(' REPRODUCED '))
      : result.status === 'NOT_REPRODUCED'
        ? pc.bgGreen(pc.black(' NOT_REPRODUCED '))
        : pc.bgYellow(pc.black(' INVALID '));

  writeOut(`\n${statusBadge} ${result.reason} (${result.elapsedMs}ms)`);
  if (result.matchedEvidence) {
    writeOut(`  Evidence: ${pc.yellow(result.matchedEvidence)}`);
  }
  if (result.deliveryOrder.length > 0) {
    writeOut(`  Network Delivery Order: ${result.deliveryOrder.join(' -> ')}`);
  }
  if (result.screenshotPath) {
    writeOut(`  Screenshot: ${result.screenshotPath}`);
  }
  if (result.tracePath) {
    writeOut(`  Trace: ${result.tracePath}`);
  }

  return result;
}
