import { access, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import * as prompts from '@clack/prompts';
import pc from 'picocolors';

export interface InitCommandOptions {
  dir?: string;
  force?: boolean;
  yes?: boolean;
  json?: boolean;
}

const CONFIG_TEMPLATE = `// ReBug configuration file (rebug.config.ts)
export default {
  replay: {
    defaultMode: 'mock',
    concurrency: 4,
    ignoreQueryParams: ['_t', 'timestamp', 'nonce', 'traceId', 'requestId'],
  },
  privacy: {
    pseudonymize: true,
    whitelistKeys: ['productId', 'sku', 'categoryCode'],
    customKeyPatterns: [],
    customValueRules: [],
  },
  plugins: [],
};
`;

async function fileExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

export async function runInitCommand(
  options: InitCommandOptions = {},
  writeOut: (text: string) => void = (t) => process.stdout.write(`${t}\n`),
) {
  const targetDir = resolve(options.dir ?? process.cwd());
  const configPath = resolve(targetDir, 'rebug.config.ts');

  const exists = await fileExists(configPath);
  if (exists && !options.force) {
    if (options.yes || options.json || !process.stdout.isTTY) {
      throw new Error(`Configuration file already exists at ${configPath}. Pass --force to overwrite.`);
    }
    const overwrite = await prompts.confirm({
      message: `${configPath} already exists. Overwrite it?`,
      initialValue: false,
    });
    if (prompts.isCancel(overwrite) || !overwrite) {
      return { created: false, path: configPath };
    }
  }

  await writeFile(configPath, CONFIG_TEMPLATE, 'utf8');

  if (options.json) {
    writeOut(JSON.stringify({ created: true, path: configPath }, null, 2));
  } else {
    writeOut(`${pc.green('✓')} Created ${pc.bold(configPath)}`);
  }

  return { created: true, path: configPath };
}
