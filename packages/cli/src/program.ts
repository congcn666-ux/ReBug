import { Command, InvalidArgumentError, Option } from 'commander';
import { runGenerateCommand, runMinimizeCommand, runVerifyCommand } from './commands/regression.js';
import { runInitCommand } from './commands/init.js';
import { runStudioCommand } from './commands/studio.js';
import { runInspectCommand } from './commands/inspect.js';
import { runReplayCommand } from './commands/replay.js';

function positiveInteger(value: string) {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n <= 0)
    throw new InvalidArgumentError('Expected a positive integer');
  return n;
}

function modeOption() {
  return new Option('-m, --mode <mode>', 'Network mode').choices(['mock', 'live']);
}

export function createCliProgram(writeOut?: (text: string) => void): Command {
  const program = new Command();

  program
    .name('rebug')
    .description(
      'ReBug — Deterministic Web Bug Reproduction, Delta Debugging Minimization & Playwright Regression Test Generator',
    )
    .version('1.2.0');

  program
    .command('inspect <file>')
    .description('Inspect metadata, race inversions, oracle, and privacy report of a .rebug bundle')
    .option('--json', 'Output machine-readable JSON')
    .action(async (file: string, opts: { json?: boolean }) => {
      await runInspectCommand(file, opts, writeOut);
    });

  program
    .command('replay <file>')
    .description(
      'Deterministically replay a .rebug bundle in Playwright with network barrier control',
    )
    .option(
      '-t, --target <url>',
      'Rewrite recorded origin to local target URL (e.g. http://localhost:5173)',
    )
    .addOption(modeOption())
    .option('--headed', 'Launch visible browser window for interactive debugging')
    .option('--slow-mo <ms>', 'Slow down actions by specified milliseconds', (v) => Number(v))
    .option('--channel <channel>', 'Browser channel: auto | chromium | chrome | msedge', 'auto')
    .option('--trace <path>', 'Save Playwright trace.zip to path')
    .option('--screenshot <path>', 'Save final page screenshot PNG to path')
    .option('--json', 'Output machine-readable JSON')
    .action(async (file: string, opts) => {
      const result = await runReplayCommand(file, opts, writeOut);
      if (result.status === 'INVALID') process.exitCode = 2;
    });

  const regression = (name: string, description: string) =>
    program
      .command(name + ' <file>')
      .description(description)
      .option('-t, --target <url>', 'Rewrite target origin and override query parameters')
      .addOption(modeOption())
      .option('--json', 'Output machine-readable JSON');

  regression('minimize', 'Reduce a reproducible recording to its essential actions and requests')
    .option('-o, --output <file>', 'Write a new .min.rebug file')
    .option('--concurrency <n>', 'Concurrent browser contexts', positiveInteger)
    .option('--max-time <seconds>', 'Probe time budget in seconds', positiveInteger)
    .option('--max-probes <n>', 'Probe count budget', positiveInteger)
    .action(async (file, opts) => {
      await runMinimizeCommand(file, opts, writeOut);
    });

  regression('generate', 'Export a standalone Playwright regression test')
    .option('-o, --output <file>', 'Write a new .spec.ts file')
    .action(async (file, opts) => {
      await runGenerateCommand(file, opts, writeOut);
    });

  regression('verify', 'Verify a fix by repeated replay')
    .option('--runs <n>', 'Number of verification rounds', positiveInteger, 5)
    .action(async (file, opts) => {
      const report = await runVerifyCommand(file, opts, writeOut);
      if (report.verdict !== 'FIXED') process.exitCode = report.verdict === 'BROKEN_TEST' ? 2 : 1;
    });

  program
    .command('init')
    .description('Create a starter rebug.config.ts configuration file')
    .option('-d, --dir <path>', 'Target directory')
    .option('-f, --force', 'Overwrite existing config file')
    .option('-y, --yes', 'Skip interactive prompts')
    .option('--json', 'Output machine-readable JSON')
    .action(async (opts) => {
      await runInitCommand(opts, writeOut);
    });

  program
    .command('studio [file]')
    .description('Open a local ReBug Studio workspace')
    .option('--web', 'Use the browser interface')
    .option('--port <port>', 'Loopback port for Web Studio (default: automatic)', positiveInteger)
    .option('--no-open', 'Print the single-use link without opening a browser')
    .action(async (file, opts) => {
      const service = await runStudioCommand(file, opts, writeOut);
      if (!service) return;
      const stop = () => {
        process.off('SIGINT', stop);
        process.off('SIGTERM', stop);
        void service.close().catch(() => {
          process.exitCode = 1;
        });
      };
      process.once('SIGINT', stop);
      process.once('SIGTERM', stop);
    });

  return program;
}

export async function runCli(argv: string[] = process.argv): Promise<void> {
  const program = createCliProgram();
  await program.parseAsync(argv);
}
