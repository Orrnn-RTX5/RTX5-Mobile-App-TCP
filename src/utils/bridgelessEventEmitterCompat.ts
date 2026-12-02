/**
 * ============================================================================
 * FILE: src/utils/bridgelessEventEmitterCompat.ts
 * ============================================================================
 *
 * WHAT THIS FILE DOES (IN SIMPLE WORDS):
 * In React Native 0.86+ / 0.88 (Fabric-only Bridgeless mode, used by Expo SDK 58
 * and iOS Expo Go), the legacy Paper renderer was removed, so `RCTEventEmitter`
 * is no longer registered as a callable JS module. However, several native iOS
 * modules (e.g. legacy `RCTEventDispatcher sendEvent:` calls from safe-area,
 * screens, or Expo Go native views) still emit legacy `RCTEventEmitter.receiveEvent`
 * calls alongside Fabric's native JSI event pipeline. Without a registered
 * `RCTEventEmitter` callable module, React Native throws a fatal JS error:
 *   `Failed to call into JavaScript module method RCTEventEmitter.receiveEvent()`
 *
 * This helper registers a lightweight no-op `RCTEventEmitter` callable module
 * strictly in Bridgeless mode via `globalThis.RN$registerCallableModule`. Because
 * C++ `ReactInstance::callableModules_.emplace(...)` never overwrites an existing
 * registration and all real UI events already flow natively through Fabric JSI,
 * this cleanly absorbs legacy `sendEvent:` calls without affecting app events.
 * ============================================================================
 */

type CallableModuleFactory = () => {
  receiveEvent: (...args: unknown[]) => void;
  receiveTouches: (...args: unknown[]) => void;
};

type BridgelessGlobal = typeof globalThis & {
  RN$Bridgeless?: boolean;
  RN$registerCallableModule?: (name: string, factory: CallableModuleFactory) => void;
  __rtx5RctEventEmitterCompatInstalled?: boolean;
};

const NOOP_RCT_EVENT_EMITTER = {
  receiveEvent(): void {},
  receiveTouches(): void {},
};

/**
 * Registers a safe no-op `RCTEventEmitter` callable JS module in RN 0.86+ Bridgeless
 * mode so stray native iOS `RCTEventDispatcher sendEvent:` calls cannot crash the app.
 */
export function installBridgelessEventEmitterCompat(
  target: BridgelessGlobal = globalThis as BridgelessGlobal,
): boolean {
  if (target.__rtx5RctEventEmitterCompatInstalled) {
    return false;
  }

  if (
    target.RN$Bridgeless !== true ||
    typeof target.RN$registerCallableModule !== 'function'
  ) {
    return false;
  }

  try {
    target.RN$registerCallableModule('RCTEventEmitter', () => NOOP_RCT_EVENT_EMITTER);
    target.__rtx5RctEventEmitterCompatInstalled = true;
    return true;
  } catch {
    return false;
  }
}
