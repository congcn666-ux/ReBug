import type { CookieRecord } from '@rebug/protocol';
import {
  REBUG_PORT_NAME,
  type BridgeToBgMessage,
  type RecorderRequest,
  type RecorderFailure,
} from '../src/shared/messages.js';
import { TabSessionManager, dataUrlToUint8Array } from '../src/shared/tab-store.js';

export default defineBackground(() => {
  const manager = new TabSessionManager(60_000);
  const documents = new Map<number, object>();
  const badges = new Map<number, number>();

  async function checkpoint(tabId: number) {
    const token = manager.captureToken(tabId);
    if (!token) return;
    try {
      const snapshot = await browser.tabs.sendMessage(tabId, {
        type: 'rebug:checkpoint',
        documentKey: manager.documentKey(tabId),
      });
      if (token === manager.captureToken(tabId) && snapshot?.type === 'checkpoint')
        manager.ingestMessage(tabId, snapshot);
    } catch {
      // A replacement document supplies its own checkpoint when the bridge starts.
    }
  }

  async function refreshTabCookies(tabId: number): Promise<void> {
    const current = documents.get(tabId);
    const token = manager.captureToken(tabId);
    if (!current || !token) return;
    try {
      const tab = await browser.tabs.get(tabId);
      if (!tab.url || !/^https?:\/\//.test(tab.url) || documents.get(tabId) !== current) return;
      const rawCookies = await browser.cookies.getAll({ url: tab.url });
      const mapped: CookieRecord[] = rawCookies.map((c) => ({
        name: c.name,
        value: c.value,
        domain: c.domain,
        path: c.path,
        httpOnly: c.httpOnly,
        secure: c.secure,
        sameSite:
          c.sameSite === 'strict' ? 'Strict' : c.sameSite === 'no_restriction' ? 'None' : 'Lax',
      }));
      if (documents.get(tabId) === current && manager.captureToken(tabId) === token)
        manager.setExtraCookies(tabId, mapped);
    } catch {
      // Ignore cookie permission errors on restricted chrome:// tabs
    }
  }

  async function captureTabErrorScreenshot(tabId: number): Promise<void> {
    const current = documents.get(tabId);
    const token = manager.captureToken(tabId);
    if (!current || !token) return;
    try {
      const tab = await browser.tabs.get(tabId);
      if (
        !tab.active ||
        tab.windowId === undefined ||
        documents.get(tabId) !== current ||
        manager.captureToken(tabId) !== token
      )
        return;
      const dataUrl = await browser.tabs.captureVisibleTab(tab.windowId, { format: 'png' });
      const after = await browser.tabs.get(tabId);
      if (
        !after.active ||
        after.windowId !== tab.windowId ||
        after.url !== tab.url ||
        manager.captureToken(tabId) !== token ||
        documents.get(tabId) !== current
      )
        return;
      const bytes = dataUrlToUint8Array(dataUrl);
      if (bytes) {
        manager.addScreenshot(tabId, 'failure.png', bytes);
      }
    } catch {
      // Ignore if tab is not visible or restricted
    }
  }

  function updateErrorBadge(tabId: number): void {
    const errors = manager.errorCount(tabId);
    if (badges.get(tabId) === errors) return;
    badges.set(tabId, errors);
    const text = errors > 0 ? String(Math.min(errors, 99)) : '';
    const action = browser.action ?? browser.browserAction;
    void action.setBadgeText({ tabId, text }).catch(() => {});
    if (errors > 0) {
      void action.setBadgeBackgroundColor({ tabId, color: '#e11d48' }).catch(() => {});
    }
  }

  // Long-lived port stream from each tab's isolated bridge content script
  browser.runtime.onConnect.addListener((port) => {
    const prefix = REBUG_PORT_NAME + ':';
    if (!port.name.startsWith(prefix) || (port.sender?.frameId ?? 0) !== 0) return;
    const tabId = port.sender?.tab?.id;
    if (tabId === undefined) return;

    documents.set(tabId, port);
    if (manager.beginDocument(tabId, port.name.slice(prefix.length))) updateErrorBadge(tabId);
    port.onDisconnect.addListener(() => {
      if (documents.get(tabId) === port) documents.delete(tabId);
    });

    port.onMessage.addListener((msg: BridgeToBgMessage) => {
      if (documents.get(tabId) !== port) return;
      const { isError } = manager.ingestMessage(tabId, msg);
      if (isError || badges.get(tabId)) updateErrorBadge(tabId);
      if (isError || msg.type === 'oracle-picked') {
        void captureTabErrorScreenshot(tabId);
      }
    });
  });

  // Popup / SidePanel RPC handler
  browser.runtime.onMessage.addListener((request: RecorderRequest, _sender, sendResponse) => {
    const failure = (code: RecorderFailure['code']): RecorderFailure => ({ ok: false, code });
    const handle = async () => {
      const { tabId } = request;
      // A tab can keep its ID through several navigations. Confirm the document
      // in the top frame, including after an idle service worker reconnect.
      let key: string | undefined;
      try {
        const identity = await browser.tabs.sendMessage(
          tabId,
          { type: 'rebug:identify' },
          { frameId: 0 },
        );
        key = identity?.documentKey;
      } catch {
        return failure('unavailable');
      }
      const current = () => documents.has(tabId) && manager.documentKey(tabId) === key;
      if (!key || !current()) return failure('unavailable');
      if (request.type !== 'get-status') {
        const tab = await browser.tabs.get(tabId);
        if (!tab.active || !current() || request.documentKey !== key) return failure('changed');
      }
      if (
        request.type === 'clear-buffer' ||
        (request.type === 'set-recording' && !request.recording)
      ) {
        await browser.tabs.sendMessage(tabId, { type: 'rebug:cancel-picker', documentKey: key });
        if (!current()) return failure('changed');
      }
      switch (request.type) {
        case 'get-status':
          return manager.getStatus(request.tabId);
        case 'set-recording': {
          const resume = request.recording && !manager.captureToken(request.tabId);
          manager.setRecording(request.tabId, request.recording);
          if (resume) await checkpoint(request.tabId);
          if (!current()) return failure('changed');
          return manager.getStatus(request.tabId);
        }
        case 'set-window-ms':
          manager.setWindowMs(request.tabId, request.windowMs);
          updateErrorBadge(request.tabId);
          return manager.getStatus(request.tabId);
        case 'clear-buffer':
          manager.clearTab(request.tabId);
          await checkpoint(request.tabId);
          if (!current()) return failure('changed');
          updateErrorBadge(request.tabId);
          return manager.getStatus(request.tabId);
        case 'set-oracle':
          manager.setOracle(request.tabId, request.oracle);
          return manager.getStatus(request.tabId);
        case 'preview-privacy': {
          await refreshTabCookies(request.tabId);
          if (!current()) return failure('changed');
          const res = manager.buildSanitizedBundle(request.tabId, {
            title: request.title,
            privacy: request.privacy,
          });
          return {
            ok: true,
            report: res.report,
            revision: manager.revision(tabId),
            previewDiffs: res.previewDiffs,
            actionCount: res.bundle.manifest.actionCount,
            networkCount: res.bundle.manifest.networkCount,
            inversionCount: res.bundle.manifest.inversionCount,
          };
        }
        case 'export-bundle': {
          await refreshTabCookies(request.tabId);
          if (!current()) return failure('changed');
          const exported = await manager.exportArchive(request.tabId, {
            title: request.title,
            screenshotKey: request.screenshotKey,
            privacy: request.privacy,
          });
          if (!current()) return failure('changed');
          return {
            ok: true,
            filename: exported.filename,
            base64: exported.base64,
            byteLength: exported.bytes.byteLength,
            report: exported.report,
          };
        }
        case 'start-picker': {
          if (!manager.captureToken(tabId)) return failure('failed');
          const result = await browser.tabs.sendMessage(tabId, {
            type: 'rebug:start-picker',
            locale: request.locale,
            documentKey: key,
          });
          if (!current() || !result?.ok) return failure('changed');
          return { ok: true };
        }
        default:
          return failure('failed');
      }
    };

    void handle().then(sendResponse, () => sendResponse(failure('failed')));
    return true; // keep message channel open for async response
  });

  browser.tabs.onRemoved.addListener((tabId) => {
    badges.delete(tabId);
    documents.delete(tabId);
    manager.removeTab(tabId);
  });
});
