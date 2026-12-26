import { JSDOM } from 'jsdom';
import { describe, expect, it, vi } from 'vitest';
import type { BugOracle } from '@rebug/protocol';
import { startElementPicker } from '../src/picker/element-picker.js';

describe('@rebug/extension Shadow DOM Element Picker', () => {
  it('picks a buggy DOM element and emits a dom-state BugOracle, then cleans up overlay', () => {
    const dom = new JSDOM(
      `<!doctype html><html><body>
        <ul data-testid="search-result-list"><li>红富士苹果 5kg 礼盒装</li></ul>
      </body></html>`,
      { url: 'http://localhost:5173/bb01' },
    );
    const doc = dom.window.document;
    const win = dom.window as unknown as Window & typeof globalThis;

    let pickedOracle: Extract<BugOracle, { kind: 'dom-state' }> | null = null;
    startElementPicker({
      targetDocument: doc,
      targetWindow: win,
      onComplete: (o) => {
        pickedOracle = o;
      },
    });

    const host = doc.querySelector('[data-rebug-ui="picker"]');
    expect(host).not.toBeNull();

    const listEl = doc.querySelector('[data-testid="search-result-list"]')!;
    listEl.dispatchEvent(new dom.window.MouseEvent('mousemove', { bubbles: true }));
    listEl.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }));

    // Confirm inside Shadow DOM modal
    const okBtn = host!.shadowRoot!.querySelector('[data-modal-ok]') as HTMLButtonElement;
    expect(okBtn).not.toBeNull();
    okBtn.click();

    const result = pickedOracle as Extract<BugOracle, { kind: 'dom-state' }> | null;
    expect(result).not.toBeNull();
    expect(result?.kind).toBe('dom-state');
    expect(result?.locator.testId).toBe('search-result-list');
    expect(result?.matcher).toBe('contains-text');
    expect(result?.expectedBadValue).toContain('红富士苹果');

    // Host overlay is removed cleanly
    expect(doc.querySelector('[data-rebug-ui="picker"]')).toBeNull();
  });

  it('replaces old listeners, treats page labels as text and validates matcher inputs', () => {
    const dom = new JSDOM('<button>Issue</button>');
    const doc = dom.window.document;
    const button = doc.querySelector('button')!;
    button.setAttribute('data-testid', '<b>untrusted label</b>');
    const onComplete = vi.fn();
    const options = {
      targetDocument: doc,
      targetWindow: dom.window as unknown as Window & typeof globalThis,
      onComplete,
    };
    const oldCancel = vi.fn();
    startElementPicker({ ...options, onCancel: oldCancel });
    startElementPicker(options);
    button.click();
    const root = doc.querySelector('[data-rebug-ui]')!.shadowRoot!;
    expect(root.querySelector('b')).toBeNull();
    expect(root.querySelector('.rb-sub')!.textContent).toContain('<b>untrusted label</b>');
    const matcher = root.querySelector('select')!;
    const ok = root.querySelector<HTMLButtonElement>('[data-modal-ok]')!;
    expect(root.activeElement).toBe(matcher);
    const setMatcher = (name: string) => {
      matcher.value = name;
      matcher.dispatchEvent(new dom.window.Event('change'));
    };
    setMatcher('attribute-equals');
    ok.click();
    expect(root.activeElement).toBe(root.querySelector('[data-attr]'));
    expect(onComplete).not.toHaveBeenCalled();
    setMatcher('contains-text');
    root.querySelector<HTMLInputElement>('[data-val]')!.value = '  ';
    ok.click();
    expect(onComplete).not.toHaveBeenCalled();
    setMatcher('exists');
    ok.click();
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(onComplete).toHaveBeenCalledWith(
      expect.objectContaining({ matcher: 'exists', expectedBadValue: '' }),
    );
    dom.window.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape' }));
    expect(oldCancel).not.toHaveBeenCalled();
  });

  it('cancels cleanly on Escape key press', () => {
    const dom = new JSDOM(`<!doctype html><html><body><div>test</div></body></html>`);
    const onCancel = vi.fn();
    startElementPicker({
      targetDocument: dom.window.document,
      targetWindow: dom.window as unknown as Window & typeof globalThis,
      onComplete: vi.fn(),
      onCancel,
    });

    dom.window.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape' }));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(dom.window.document.querySelector('[data-rebug-ui="picker"]')).toBeNull();
  });
});
