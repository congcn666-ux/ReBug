import { expect, it } from 'vitest';
import { normalizeActions, ProbePool, runStage3EdgeRelaxation } from '../src/index.js';
import { buildBB01Fixture } from './e2e/bugbench-fixtures.js';

it('retains the barrier without claiming necessity on an invalid probe', async () => {
  const bundle = buildBB01Fixture('https://example.test');
  const graph = await runStage3EdgeRelaxation(
    bundle.snapshot,
    normalizeActions(bundle.actions, bundle.network),
    bundle.network,
    bundle.causalGraph,
    new ProbePool(),
    async () => 'INVALID',
  );
  expect(graph.responseOrderEdges).toEqual(bundle.causalGraph.responseOrderEdges);
  expect(graph.responseOrderEdges[0]?.required).toBeUndefined();
});
