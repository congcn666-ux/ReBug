import { LogicalClock, captureEnvironmentSnapshot, installDomListener } from '@rebug/capture-core';
import { startElementPicker } from '../src/picker/element-picker.js';
import {
  REBUG_MSG_SOURCE,
  REBUG_PORT_NAME,
  type BridgeToBgMessage,
  type MainToBridgeMessage,
} from '../src/shared/messages.js';

export default defineContentScript({
  matches: ['<all_urls>'],
  runAt: 'document_start',
  main() {
    const clock = new LogicalClock(undefined, 0);
    // Reconnecting to a service worker keeps the same identity. A new document
    // in the same tab starts a separate recording with a fresh performance clock.
    const documentKey = crypto.getRandomValues(new Uint32Array(4)).join('-');
    let trustedNonce: string | null = null;
    let port: ReturnType<typeof browser.runtime.connect> | null = null;

    const ensurePort = () => {
      if (port) return port;
      try {
        const connection = browser.runtime.connect({ name: REBUG_PORT_NAME + ':' + documentKey });
        port = connection;
        connection.onDisconnect.addListener(() => {
          if (port === connection) port = null;
        });
      } catch {
        port = null;
      }
      return port;
    };

    const sendToBackground = (msg: BridgeToBgMessage) => {
      const activePort = ensurePort();
      if (!activePort) return;
      try {
        activePort.postMessage(msg);
      } catch {
        port = null;
      }
    };

    // Emit initial checkpoint once DOM is ready (or immediately if already interactive)
    const checkpoint = (): BridgeToBgMessage => {
      const snapshot = captureEnvironmentSnapshot(clock, window, document);
      return { type: 'checkpoint', snapshot, perfTime: clock.perfNow() };
    };
    const sendCheckpoint = () => sendToBackground(checkpoint());

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', sendCheckpoint, { once: true });
    } else {
      sendCheckpoint();
    }

    // Listen for validated MAIN-world hook messages
    window.addEventListener('message', (event: MessageEvent) => {
      if (event.source !== window) return;
      const data = event.data as Partial<MainToBridgeMessage> | null;
      if (!data || data.source !== REBUG_MSG_SOURCE || typeof data.nonce !== 'string') return;

      if (data.payload?.kind === 'handshake') {
        if (trustedNonce === null) {
          trustedNonce = data.nonce;
        }
        return;
      }

      if (trustedNonce !== null && data.nonce !== trustedNonce) return;
      if (!data.payload) return;

      if (data.payload.kind === 'net') {
        sendToBackground({ type: 'net', event: data.payload.event });
      } else if (data.payload.kind === 'diag') {
        sendToBackground({ type: 'diag', event: data.payload.event });
      } else if (data.payload.kind === 'nav') {
        const snapshot = captureEnvironmentSnapshot(clock, window, document);
        sendToBackground({
          type: 'action',
          action: { ...data.payload.event, id: clock.nextId('nav') },
          snapshot,
        });
      }
    });

    let stopPicker: (() => void) | undefined;
    // Capture-phase DOM interaction events in isolated world
    installDomListener(clock, (action) => {
      if (!stopPicker) sendToBackground({ type: 'action', action });
    });

    // Listen for Element Picker start command from Popup/SidePanel via Background
    browser.runtime.onMessage.addListener(
      (msg: { type?: string; documentKey?: string; locale?: 'en' | 'zh-CN' }, _sender, respond) => {
        if (msg?.type === 'rebug:identify') {
          if (!port) sendCheckpoint();
          respond({ documentKey });
          return;
        }
        if (msg?.documentKey !== documentKey) return;
        if (msg?.type === 'rebug:checkpoint') {
          respond(checkpoint());
          return;
        }
        if (msg?.type === 'rebug:cancel-picker') {
          stopPicker?.();
          stopPicker = undefined;
          respond({ ok: true });
          return;
        }
        if (msg?.type === 'rebug:start-picker') {
          stopPicker?.();
          stopPicker = startElementPicker({
            locale: msg.locale,
            onCancel: () => {
              stopPicker = undefined;
            },
            onComplete: (oracle) => {
              stopPicker = undefined;
              sendToBackground({ type: 'oracle-picked', oracle });
            },
          });
          respond({ ok: true });
        }
      },
    );
  },
});
