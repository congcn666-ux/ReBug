import { runCli } from './program.js';

runCli(process.argv).catch((err) => {
  const message = err instanceof Error ? err.message : String(err);
  console.error(process.argv.includes('--json') ? JSON.stringify({ error: message }) : message);
  process.exitCode = 1;
});
