import { describe, expect, it } from 'vitest';
import type { ActionEvent, CausalGraph, NetworkRecord } from '@rebug/protocol';
import {
  normalizeActions,
  remapCausalGraphForNormalizedActions,
} from '../src/index.js';

const searchInputLocator = {
  tagName: 'input',
  testId: 'search-input',
  cssSelector: 'input[data-testid="search-input"]',
  xpath: '//input[@data-testid="search-input"]',
};

function mkInput(id: string, seq: number, perfTime: number, value: string): ActionEvent {
  return {
    id,
    seq,
    perfTime,
    wallTime: 1700000000000 + perfTime,
    type: 'input',
    url: 'http://localhost:5173/bb01',
    locator: searchInputLocator,
    value,
  };
}

function mkNet(id: string, startSeq: number, endSeq: number, startPerf: number): NetworkRecord {
  return {
    id,
    url: `http://localhost:5173/api/search?id=${id}`,
    method: 'GET',
    resourceType: 'fetch',
    requestHeaders: {},
    responseStatus: 200,
    startSeq,
    endSeq,
    startPerfTime: startPerf,
    endPerfTime: startPerf + 100,
    durationMs: 100,
  };
}

describe('@rebug/engine Action Normalizer', () => {
  it('merges consecutive inputs with no intervening network request into 1 atomic fill', () => {
    const actions: ActionEvent[] = [
      mkInput('a1', 1, 100, '苹'),
      mkInput('a2', 2, 140, '苹果'),
      mkInput('a3', 3, 180, '苹果手'),
      mkInput('a4', 4, 220, '苹果手机'),
      {
        ...mkInput('a5', 5, 250, '苹果手机'),
        type: 'change',
      },
    ];

    const normalized = normalizeActions(actions, []);
    expect(normalized).toHaveLength(1);
    expect(normalized[0]?.kind).toBe('fill');
    expect(normalized[0]?.value).toBe('苹果手机');
    expect(normalized[0]?.isSyntheticGroup).toBe(true);
    expect(normalized[0]?.sourceActionIds).toEqual(['a1', 'a2', 'a3', 'a4', 'a5']);
    expect(normalized[0]?.endSeq).toBe(5);
  });

  it('MUST split consecutive inputs into 2 separate fills when a network startSeq falls between them (search race invariant)', () => {
    const actions: ActionEvent[] = [
      mkInput('a1', 1, 100, '苹'),
      mkInput('a2', 2, 130, '苹果'),
      // Req #1 fires at startSeq=3!
      mkInput('a3', 4, 300, '苹果手'),
      mkInput('a4', 5, 340, '苹果手机'),
      // Req #2 fires at startSeq=6!
    ];
    const network: NetworkRecord[] = [
      mkNet('req_1', 3, 8, 150),
      mkNet('req_2', 6, 7, 360),
    ];

    const normalized = normalizeActions(actions, network);
    expect(normalized).toHaveLength(2);
    expect(normalized[0]?.value).toBe('苹果');
    expect(normalized[0]?.sourceActionIds).toEqual(['a1', 'a2']);
    expect(normalized[1]?.value).toBe('苹果手机');
    expect(normalized[1]?.sourceActionIds).toEqual(['a3', 'a4']);

    // Verify causal graph remapping maps a2 -> a1 and a4 -> a3 cleanly
    const rawGraph: CausalGraph = {
      actionTriggers: [
        { actionId: 'a2', requestId: 'req_1' },
        { actionId: 'a4', requestId: 'req_2' },
      ],
      responseOrderEdges: [
        { beforeRequestId: 'req_2', afterRequestId: 'req_1', isInversion: true, overlapMs: 100 },
      ],
      responseBeforeAction: [],
    };
    const remapped = remapCausalGraphForNormalizedActions(rawGraph, normalized);
    expect(remapped.actionTriggers).toEqual([
      { actionId: 'a1', requestId: 'req_1' },
      { actionId: 'a3', requestId: 'req_2' },
    ]);
  });

  it('merges consecutive scroll events and flags no-op static div clicks as lowPriority', () => {
    const actions: ActionEvent[] = [
      {
        id: 's1',
        seq: 1,
        perfTime: 100,
        wallTime: 1700000000100,
        type: 'scroll',
        url: 'http://localhost:5173/',
        scrollPos: { x: 0, y: 120 },
      },
      {
        id: 's2',
        seq: 2,
        perfTime: 250,
        wallTime: 1700000000250,
        type: 'scroll',
        url: 'http://localhost:5173/',
        scrollPos: { x: 0, y: 480 },
      },
      {
        id: 'c_bg',
        seq: 3,
        perfTime: 400,
        wallTime: 1700000000400,
        type: 'click',
        url: 'http://localhost:5173/',
        locator: {
          tagName: 'div',
          cssSelector: 'main > div',
          xpath: '/html/body/main/div',
        },
      },
      {
        id: 'c_btn',
        seq: 4,
        perfTime: 600,
        wallTime: 1700000000600,
        type: 'click',
        url: 'http://localhost:5173/',
        locator: {
          tagName: 'button',
          role: { role: 'button', name: '提交' },
          cssSelector: 'button',
          xpath: '//button',
        },
      },
    ];

    const normalized = normalizeActions(actions, []);
    expect(normalized).toHaveLength(3);
    expect(normalized[0]?.kind).toBe('scroll');
    expect(normalized[0]?.scrollPos).toEqual({ x: 0, y: 480 });
    expect(normalized[1]?.id).toBe('c_bg');
    expect(normalized[1]?.lowPriority).toBe(true);
    expect(normalized[2]?.id).toBe('c_btn');
    expect(normalized[2]?.lowPriority).toBeUndefined();
  });

  it('preserves checkbox change events as check actions instead of fill', () => {
    const actions: ActionEvent[] = [
      {
        id: 'chk_1',
        seq: 1,
        perfTime: 100,
        wallTime: 1700000000100,
        type: 'change',
        url: 'http://localhost:5173/bb03',
        value: 'true',
        locator: {
          tagName: 'input',
          testId: 'bb03-invoice',
          role: { role: 'checkbox', name: '需要电子增值税发票' },
          cssSelector: 'input[data-testid="bb03-invoice"]',
          xpath: '//input[@data-testid="bb03-invoice"]',
        },
      },
    ];
    const normalized = normalizeActions(actions, []);
    expect(normalized[0]?.kind).toBe('check');
  });
});
