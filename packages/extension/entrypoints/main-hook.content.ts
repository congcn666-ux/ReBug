import {
  LogicalClock,
  installDiagnosticsHook,
  installFetchHook,
  installNavigationHook,
  installXhrHook,
} from '@rebug/capture-core';
import { REBUG_MSG_SOURCE, type MainToBridgeMessage, type MainWorldPayload } from '../src/shared/messages.js';

function createRandomNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export default defineContentScript({
  matches: ['<all_urls>'],
  runAt: 'document_start',
  world: 'MAIN',
  main() {
    const nonce = createRandomNonce();
    const clock = new LogicalClock(undefined, 0);

    const post = (payload: MainWorldPayload) => {
      const msg: MainToBridgeMessage = {
        source: REBUG_MSG_SOURCE,
        nonce,
        payload,
      };
      window.postMessage(msg, '*');
    };

    // Announce per-page random nonce before page scripts run so bridge locks onto it
    post({ kind: 'handshake' });

    installFetchHook(clock, (event) => post({ kind: 'net', event }));
    installXhrHook(clock, (event) => post({ kind: 'net', event }));
    installDiagnosticsHook(clock, (event) => post({ kind: 'diag', event }));
    installNavigationHook(clock, (event) => post({ kind: 'nav', event }));
  },
});
