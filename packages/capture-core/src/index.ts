export { LogicalClock, type ClockSource } from './clock.js';

export {
  isStableId,
  isMeaningfulClass,
  normalizeInteractiveTarget,
  computeImplicitRole,
  findAssociatedLabel,
  computeAccessibleName,
  buildCssSelector,
  buildXPath,
  extractLocatorBundle,
} from './locator/index.js';

export {
  DEFAULT_MAX_BODY_BYTES,
  installFetchHook,
  installXhrHook,
  type RawNetStartEvent,
  type RawNetEndEvent,
  type RawNetErrorEvent,
  type RawNetEvent,
  type NetworkHookOptions,
} from './hooks/network.js';

export {
  installDiagnosticsHook,
  type DiagnosticsHookOptions,
} from './hooks/diagnostics.js';

export {
  installNavigationHook,
  type NavigationHookOptions,
} from './hooks/navigation.js';

export {
  EpochRingBuffer,
  type EpochRingBufferOptions,
  type RingBufferSnapshotData,
} from './buffer/epoch-ring-buffer.js';

export {
  isMaskedElement,
  captureEnvironmentSnapshot,
  installDomListener,
  type DomListenerOptions,
} from './dom/listener.js';

export {
  CaptureSession,
  type CaptureSessionOptions,
  type ExportArchiveResult,
} from './session.js';
