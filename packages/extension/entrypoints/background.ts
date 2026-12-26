import type { CookieRecord } from '@rebug/protocol';
import {
  REBUG_PORT_NAME,
  type BridgeToBgMessage,
  type UiToBgRequest,
} from '../src/shared/messages.js';
import { TabSessionManager, dataUrlToUint8Array } from '../src/shared/tab-store.js';

export default defineBackground(() => {
  const manager = new TabSessionManager(60_000);

  async function refreshTabCookies(tabId: number): Promise<void> {
    try {
      const tab = await browser.tabs.get(tabId);
      if (!tab.url || !/^https?:\/\//.test(tab.url)) return;
      const rawCookies = await browser.cookies.getAll({ url: tab.url });
      const mapped: CookieRecord[] = rawCookies.map((c) => ({
        name: c.name,
        value: c.value,
        domain: c.domain,
        path: c.path,
        httpOnly: c.httpOnly,
        secure: c.secure,
        sameSite:
          c.sameSite === 'strict'
            ? 'Strict'
            : c.sameSite === 'no_restriction'
              ? 'None'
              : 'Lax',
      }));
      manager.setExtraCookies(tabId, mapped);
    } catch {
      // Ignore cookie permission errors on restricted chrome:// tabs
    }
  }

  async function captureTabErrorScreenshot(tabId: number): Promise<void> {
    try {
      const tab = await browser.tabs.get(tabId);
      if (!tab.active || tab.windowId === undefined) return;
      const dataUrl = await browser.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
      const bytes = dataUrlToUint8Array(dataUrl);
      if (bytes) {
        manager.addScreenshot(tabId, 'failure.png', bytes);
      }
    } catch {
      // Ignore if tab is not visible or restricted
    }
  }

  function updateErrorBadge(tabId: number): void {
    const status = manager.getStatus(tabId);
    const text = status.errorCount > 0 ? String(Math.min(status.errorCount, 99)) : '';
    void browser.action.setBadgeText({ tabId, text }).catch(() => {});
    if (status.errorCount > 0) {
      void browser.action.setBadgeBackgroundColor({ tabId, color: '#e11d48' }).catch(() => {});
    }
  }

  // Long-lived port stream from each tab's isolated bridge content script
  browser.runtime.onConnect.addListener((port) => {
    if (port.name !== REBUG_PORT_NAME) return;
    const tabId = port.sender?.tab?.id;
    if (tabId === undefined) return;

    void refreshTabCookies(tabId);

    port.onMessage.addListener((msg: BridgeToBgMessage) => {
      const { isError } = manager.ingestMessage(tabId, msg);
      if (isError) {
        updateErrorBadge(tabId);
        void captureTabErrorScreenshot(tabId);
      } else if (msg.type === 'oracle-picked') {
        void captureTabErrorScreenshot(tabId);
      }
    });
  });

  // Popup / SidePanel RPC handler
  browser.runtime.onMessage.addListener((request: UiToBgRequest, _sender, sendResponse) => {
    const handle = async () => {
      switch (request.type) {
        case 'get-status':
          return manager.getStatus(request.tabId);
        case 'set-recording':
          manager.setRecording(request.tabId, request.recording);
          return manager.getStatus(request.tabId);
        case 'set-window-ms':
          manager.setWindowMs(request.tabId, request.windowMs);
          return manager.getStatus(request.tabId);
        case 'clear-buffer':
          manager.clearTab(request.tabId);
          updateErrorBadge(request.tabId);
          return manager.getStatus(request.tabId);
        case 'set-oracle':
          manager.setOracle(request.tabId, request.oracle);
          return manager.getStatus(request.tabId);
        case 'preview-privacy': {
          await refreshTabCookies(request.tabId);
          const res = manager.buildSanitizedBundle(request.tabId, { privacy: request.privacy });
          return {
            ok: true,
            report: res.report,
            previewDiffs: res.previewDiffs,
            actionCount: res.bundle.manifest.actionCount,
            networkCount: res.bundle.manifest.networkCount,
            inversionCount: res.bundle.manifest.inversionCount,
          };
        }
        case 'export-bundle': {
          await refreshTabCookies(request.tabId);
          const exported = await manager.exportArchive(request.tabId, {
            title: request.title,
            privacy: request.privacy,
          });
          return {
            ok: true,
            filename: exported.filename,
            base64: exported.base64,
            byteLength: exported.bytes.byteLength,
            report: exported.report,
          };
        }
        case 'start-picker': {
          await browser.tabs.sendMessage(request.tabId, { type: 'rebug:start-picker' });
          return { ok: true };
        }
        default:
          return { ok: false };
      }
    };

    void handle().then(sendResponse);
    return true; // keep message channel open for async response
  });

  browser.tabs.onRemoved.addListener((tabId) => {
    manager.removeTab(tabId);
  });
});
