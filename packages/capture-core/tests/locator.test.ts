import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';
import {
  LogicalClock,
  extractLocatorBundle,
  isMeaningfulClass,
  isStableId,
  normalizeInteractiveTarget,
} from '../src/index.js';

function createDom(html: string): Document {
  return new JSDOM(`<!doctype html><html><body>${html}</body></html>`).window.document;
}

describe('@rebug/capture-core LogicalClock', () => {
  it('generates strictly monotonic sequences, relative perfTime, and formatted IDs', () => {
    let fakePerf = 1000;
    let fakeWall = 1700000000000;
    const clock = new LogicalClock({
      perfNow: () => fakePerf,
      wallNow: () => fakeWall,
    });

    const first = clock.stamp('act');
    fakePerf = 1125.4567;
    fakeWall = 1700000000125;
    const second = clock.stamp('req');

    expect(first).toEqual({
      id: 'act_0001',
      seq: 1,
      perfTime: 0,
      wallTime: 1700000000000,
    });
    expect(second).toEqual({
      id: 'req_0002',
      seq: 2,
      perfTime: 125.457,
      wallTime: 1700000000125,
    });
    expect(clock.currentSeq()).toBe(2);

    clock.reset();
    expect(clock.currentSeq()).toBe(0);
    expect(clock.nextSeq()).toBe(1);
  });
});

describe('@rebug/capture-core Multi-Locator extraction', () => {
  it('filters dynamic framework IDs and CSS-in-JS/Tailwind classes', () => {
    expect(isStableId('checkout-submit')).toBe(true);
    expect(isStableId('userEmail')).toBe(true);
    expect(isStableId('rc_select_12')).toBe(false);
    expect(isStableId('el-id-9482-3')).toBe(false);
    expect(isStableId('mui-42')).toBe(false);
    expect(isStableId(':r1a:')).toBe(false);
    expect(isStableId('css-9a8f1c')).toBe(false);
    expect(isStableId('radix-:r0:')).toBe(false);
    expect(isStableId('item-550e8400-e29b-41d4-a716-446655440000')).toBe(false);

    expect(isMeaningfulClass('product-card')).toBe(true);
    expect(isMeaningfulClass('css-1x8ab2')).toBe(false);
    expect(isMeaningfulClass('flex')).toBe(false);
    expect(isMeaningfulClass('px-4')).toBe(false);
    expect(isMeaningfulClass('hover:bg-blue-500')).toBe(false);
  });

  it('1. extracts data-testid with top priority and clean selector', () => {
    const doc = createDom(`<input data-testid="search-input" placeholder="搜索商品..." />`);
    const el = doc.querySelector('input')!;
    const loc = extractLocatorBundle(el);
    expect(loc.testId).toBe('search-input');
    expect(loc.placeholder).toBe('搜索商品...');
    expect(loc.role).toEqual({ role: 'textbox', name: '搜索商品...' });
    expect(loc.cssSelector).toBe('input[data-testid="search-input"]');
    expect(loc.xpath).toBe('//input[@data-testid="search-input"]');
  });

  it('2. normalizes nested icon/span clicks up to the enclosing button', () => {
    const doc = createDom(`
      <button type="button" class="flex items-center px-4 submit-btn">
        <svg><path d="M0 0"></path></svg>
        <span>提交订单</span>
      </button>
    `);
    const span = doc.querySelector('span')!;
    const normalized = normalizeInteractiveTarget(span);
    expect(normalized?.tagName.toLowerCase()).toBe('button');

    const loc = extractLocatorBundle(span);
    expect(loc.tagName).toBe('button');
    expect(loc.role).toEqual({ role: 'button', name: '提交订单' });
    expect(loc.text).toBe('提交订单');
    expect(loc.cssSelector).toContain('button.submit-btn');
    expect(loc.cssSelector).not.toContain('.flex');
    expect(loc.cssSelector).not.toContain('.px-4');
  });

  it('3. resolves explicit <label for> and stable id for form inputs', () => {
    const doc = createDom(`
      <form id="order-form">
        <label for="phone-field">手机号码</label>
        <input id="phone-field" name="phone" type="tel" />
      </form>
    `);
    const input = doc.getElementById('phone-field')!;
    const loc = extractLocatorBundle(input);
    expect(loc.id).toBe('phone-field');
    expect(loc.label).toBe('手机号码');
    expect(loc.role).toEqual({ role: 'textbox', name: '手机号码' });
    expect(loc.cssSelector).toBe('#phone-field');
  });

  it('4. resolves enclosing <label> text for checkbox inputs', () => {
    const doc = createDom(`<label><input type="checkbox" name="agree" /> 我同意服务条款</label>`);
    const checkbox = doc.querySelector('input')!;
    const loc = extractLocatorBundle(checkbox);
    expect(loc.label).toBe('我同意服务条款');
    expect(loc.role).toEqual({ role: 'checkbox', name: '我同意服务条款' });
  });

  it('5. ignores dynamic framework IDs (rc_select_12 / css-9a8f1c) in locator.id and cssSelector', () => {
    const doc = createDom(`
      <div id="rc_select_12" class="css-9a8f1c">
        <button id="el-id-9482-3" aria-label="关闭弹窗">×</button>
      </div>
    `);
    const btn = doc.querySelector('button')!;
    const loc = extractLocatorBundle(btn);
    expect(loc.id).toBeUndefined();
    expect(loc.role).toEqual({ role: 'button', name: '关闭弹窗' });
    expect(loc.cssSelector).not.toContain('rc_select_12');
    expect(loc.cssSelector).not.toContain('el-id-9482-3');
    expect(loc.cssSelector).not.toContain('css-9a8f1c');
  });

  it('6. handles aria-labelledby composite names', () => {
    const doc = createDom(`
      <span id="lbl-1">折扣</span>
      <span id="lbl-2">方案</span>
      <select aria-labelledby="lbl-1 lbl-2"><option value="vip">VIP</option></select>
    `);
    const sel = doc.querySelector('select')!;
    const loc = extractLocatorBundle(sel);
    expect(loc.role).toEqual({ role: 'combobox', name: '折扣 方案' });
  });

  it('7. handles anchor links with href and nested spans', () => {
    const doc = createDom(`<nav><a href="/detail/1"><span class="title">iPhone 17</span></a></nav>`);
    const span = doc.querySelector('span')!;
    const loc = extractLocatorBundle(span);
    expect(loc.tagName).toBe('a');
    expect(loc.role).toEqual({ role: 'link', name: 'iPhone 17' });
  });

  it('8. disambiguates sibling list items without attributes via :nth-of-type and XPath', () => {
    const doc = createDom(`
      <ul data-testid="result-list">
        <li>红富士苹果</li>
        <li>青苹果</li>
        <li>蛇果</li>
      </ul>
    `);
    const secondLi = doc.querySelectorAll('li')[1]!;
    const loc = extractLocatorBundle(secondLi);
    expect(loc.text).toBe('青苹果');
    expect(loc.role).toEqual({ role: 'listitem', name: '青苹果' });
    expect(loc.cssSelector).toBe('ul[data-testid="result-list"] > li:nth-of-type(2)');
    expect(loc.xpath).toContain('li[2]');
  });

  it('9. supports data-cy and data-test fallback testId attributes', () => {
    const doc = createDom(`<button data-cy="pay-now">立即支付</button>`);
    const loc = extractLocatorBundle(doc.querySelector('button')!);
    expect(loc.testId).toBe('pay-now');
    expect(loc.cssSelector).toBe('button[data-cy="pay-now"]');
  });

  it('10. extracts input[type=submit] value as button role name', () => {
    const doc = createDom(`<form><input type="submit" value="确认结算" /></form>`);
    const loc = extractLocatorBundle(doc.querySelector('input')!);
    expect(loc.role).toEqual({ role: 'button', name: '确认结算' });
  });

  it('11. extracts searchbox and spinbutton implicit roles', () => {
    const doc = createDom(`
      <input type="search" placeholder="站内搜索" />
      <input type="number" aria-label="购买数量" />
    `);
    const inputs = doc.querySelectorAll('input');
    expect(extractLocatorBundle(inputs[0]!).role).toEqual({ role: 'searchbox', name: '站内搜索' });
    expect(extractLocatorBundle(inputs[1]!).role).toEqual({ role: 'spinbutton', name: '购买数量' });
  });

  it('12. extracts custom ARIA role="tab" elements accurately', () => {
    const doc = createDom(`<div role="tablist"><div role="tab">全部订单</div><div role="tab">待付款</div></div>`);
    const tab2 = doc.querySelectorAll('[role="tab"]')[1]!;
    const loc = extractLocatorBundle(tab2);
    expect(loc.role).toEqual({ role: 'tab', name: '待付款' });
    expect(loc.text).toBe('待付款');
  });
});
