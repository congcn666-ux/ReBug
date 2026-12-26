import { fileURLToPath } from 'node:url';
import { startBugBenchServer } from '../examples/bugbench/dist-server/server.mjs';

// The sample recording uses this origin for the app and the API.
const server = await startBugBenchServer({
  port: 4174,
  staticDir: fileURLToPath(new URL('../examples/bugbench/dist', import.meta.url)),
});
console.log('BugBench ' + server.url + '/bb01?mode=buggy');
