import type { Browser } from 'playwright';
import { buildBB01Fixture, buildBB03Fixture } from './bugbench-fixtures.js';
export function raceWithIncidentalEdge(url: string) {
  const base = buildBB01Fixture(url);
  // Use a precise race-mismatch Oracle: input holds "苹果手机" YET results show stale "红富士苹果"!
  // (A weaker oracle checking only "红富士苹果" would legitimately be minimized to 1 action: typing "苹果" alone!)
  const withExtra = {
    ...base,
    oracle: {
      kind: 'custom-script' as const,
      predicateSource: `
          const input = document.querySelector('[data-testid="search-input"]');
          const list = document.querySelector('[data-testid="search-result-list"]');
          return Boolean(input && input.value === '苹果手机' && list && list.textContent && list.textContent.includes('红富士苹果'));
        `,
    },
    network: [
      ...base.network,
      {
        id: 'req_health_ping',
        url: `${url}/api/health`,
        method: 'GET',
        resourceType: 'fetch' as const,
        requestHeaders: {},
        responseStatus: 200,
        responseHeaders: { 'content-type': 'application/json' },
        responseBody: '{"ok":true}',
        startSeq: 1,
        endSeq: 3,
        startPerfTime: 50,
        endPerfTime: 180,
        durationMs: 130,
      },
    ],
    causalGraph: {
      ...base.causalGraph,
      responseOrderEdges: [
        ...base.causalGraph.responseOrderEdges,
        {
          beforeRequestId: 'req_health_ping',
          afterRequestId: 'req_apple',
          isInversion: false,
          overlapMs: 60,
        },
      ],
    },
  };

  return withExtra;
}
export async function checkoutCheckpoint(url: string, browser: Browser) {
  const bundle = buildBB03Fixture(url, 10);
  const page = await browser.newPage();
  try {
    await page.goto(bundle.snapshot.url);
    for (const action of bundle.actions) {
      await page.getByTestId(action.locator!.testId!).click();
      if (action.id === 'act_tab_checkout') {
        bundle.checkpoints.push({
          ...bundle.snapshot,
          id: 'checkout',
          baseSeq: action.seq,
          sessionStorage: await page.evaluate(() => ({ ...sessionStorage })),
        });
        break;
      }
    }
  } finally {
    await page.close();
  }

  return bundle;
}
