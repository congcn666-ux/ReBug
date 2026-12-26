import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { FixVerifier, Minimizer, PluginHost, loadConfig, type ReplayMode } from '@rebug/engine';
import { generatePlaywrightTest } from '@rebug/codegen';
import { unpackRebugBundle } from '@rebug/protocol';

interface CommonOptions {
  target?: string;
  mode?: ReplayMode;
  json?: boolean;
}

export interface MinimizeCommandOptions extends CommonOptions {
  output?: string;
  concurrency?: number;
  maxTime?: number;
  maxProbes?: number;
}

export interface GenerateCommandOptions extends CommonOptions {
  output?: string;
}

export interface VerifyCommandOptions extends CommonOptions {
  runs?: number;
}

const print = (text: string) => {
  process.stdout.write(text + '\n');
};

async function save(path: string, data: string | Uint8Array) {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, data, { flag: 'wx' });
}

export async function runMinimizeCommand(
  file: string,
  options: MinimizeCommandOptions = {},
  writeOut = print,
) {
  const plugins = new PluginHost(await loadConfig());
  const output = resolve(options.output ?? file.replace(/\.rebug$/i, '') + '.min.rebug');
  const result = await new Minimizer().minimizeArchive(await readFile(file), {
    ...plugins.replayOptions(),
    mode: options.mode ?? plugins.config.replay?.defaultMode,
    targetBaseUrl: options.target,
    concurrency: options.concurrency ?? plugins.config.replay?.concurrency,
    maxTimeMs: options.maxTime === undefined ? undefined : options.maxTime * 1000,
    maxProbes: options.maxProbes,
    onProgress: options.json
      ? undefined
      : (event) =>
          writeOut(
            `[${event.stage} #${event.round}] best=${event.bestActionCount} edges=${event.currentEdgeCount} probes=${event.probesUsed} elapsed=${event.elapsedMs}ms`,
          ),
  });
  const { archiveBytes, minimizedBundle: _, ...stats } = result;
  await save(output, archiveBytes);
  writeOut(
    options.json
      ? JSON.stringify({ output, ...stats })
      : `${stats.originalActionCount} -> ${stats.minimizedActionCount} actions, ${stats.requiredRaceEdges} required edges. Saved ${output}`,
  );
  return { output, ...stats };
}

export async function runGenerateCommand(
  file: string,
  options: GenerateCommandOptions = {},
  writeOut = print,
) {
  const plugins = new PluginHost(await loadConfig());
  const bundle = await unpackRebugBundle(await readFile(file), { hydrateBlobs: true });
  const output = resolve(options.output ?? file.replace(/\.rebug$/i, '') + '.spec.ts');
  const mode = options.mode ?? plugins.config.replay?.defaultMode ?? 'mock';
  const { code } = await generatePlaywrightTest(bundle, {
    plugins,
    mode,
    targetBaseUrl: options.target,
  });
  await save(output, code);
  writeOut(options.json ? JSON.stringify({ output, mode }) : 'Saved ' + output);
  return { output, mode };
}

export async function runVerifyCommand(
  file: string,
  options: VerifyCommandOptions = {},
  writeOut = print,
) {
  const plugins = new PluginHost(await loadConfig());
  const report = await new FixVerifier().verifyArchive(await readFile(file), {
    ...plugins.replayOptions(),
    mode: options.mode ?? plugins.config.replay?.defaultMode,
    targetBaseUrl: options.target,
    runs: options.runs,
    onRound: options.json
      ? undefined
      : (r) => writeOut(`#${r.round} ${r.verdict} (${r.elapsedMs}ms) ${r.reason}`),
  });
  writeOut(
    options.json
      ? JSON.stringify(report)
      : `${report.verdict} (${report.passedRuns}/${report.requestedRuns})`,
  );
  return report;
}
