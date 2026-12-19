import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

test('useTcpStatusPoller deduplicates rapid 350ms foreground stagger timers across AppState transitions', async () => {
  const source = readFileSync(resolve(process.cwd(), 'src/hooks/useTcpStatusPoller.ts'), 'utf8');
  const transpiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;

  let probeCalls = 0;
  let scheduledTimersCount = 0;
  let clearedTimersCount = 0;
  const activeTimers = new Set<ReturnType<typeof setTimeout>>();
  const appStateListeners = new Set<(state: string) => void>();
  const appStateMock = {
    currentState: 'active',
    addEventListener: (_event: string, listener: (state: string) => void) => {
      appStateListeners.add(listener);
      return { remove: () => appStateListeners.delete(listener) };
    },
  };

  let capturedEffectCleanup: (() => void) | undefined;
  let currentAppForeground = false;
  const refStore = { current: false };

  const exportsObj: Record<string, unknown> = {};
  const moduleObj = { exports: exportsObj };

  runInNewContext(transpiled, {
    exports: exportsObj,
    module: moduleObj,
    console,
    Date,
    setTimeout: ((fn: (...args: unknown[]) => void, delay?: number, ...args: unknown[]) => {
      scheduledTimersCount += 1;
      const handle = setTimeout(() => {
        activeTimers.delete(handle);
        fn(...args);
      }, delay);
      activeTimers.add(handle);
      return handle;
    }) as typeof setTimeout,
    clearTimeout: ((handle?: ReturnType<typeof setTimeout>) => {
      if (handle && activeTimers.has(handle)) {
        clearedTimersCount += 1;
        activeTimers.delete(handle);
      }
      clearTimeout(handle);
    }) as typeof clearTimeout,
    require: (specifier: string) => {
      switch (specifier) {
        case 'react':
          return {
            useCallback: <T,>(fn: T) => fn,
            useRef: () => refStore,
            useEffect: (effect: () => (() => void) | void) => {
              capturedEffectCleanup?.();
              capturedEffectCleanup = effect() ?? undefined;
            },
          };
        case 'react-native':
          return {
            AppState: appStateMock,
            Platform: { OS: 'ios' },
          };
        case '@react-native-community/netinfo':
          return {
            __esModule: true,
            default: {
              fetch: async () => ({ isConnected: true, isInternetReachable: true }),
              addEventListener: () => () => undefined,
            },
          };
        case '../state/connectionLatency':
          return {
            probeGatewayLatencyOnce: async () => {
              probeCalls += 1;
            },
            setConnectionNetworkOnline: () => undefined,
            subscribeConnectionLatency: () => () => undefined,
          };
        case '../utils/apiLatency':
          return {
            isTimedFetchBackgroundSuspended: () => false,
            isTimedFetchOtaReloadQuiesced: () => false,
          };
        case '../utils/interactionLifecycle':
          return {
            interactionLifecycle: { isForeground: () => true },
          };
        case '../utils/networkQuality':
          return {
            isOfflineNetwork: () => false,
            updateNetworkQualityFromNetInfo: () => undefined,
          };
        case './useAppForeground':
          return {
            useAppForeground: () => currentAppForeground,
          };
        default:
          throw new Error(`Unexpected import in useTcpStatusPoller test: ${specifier}`);
      }
    },
  });

  const { useTcpStatusPoller } = moduleObj.exports as {
    useTcpStatusPoller: (opts?: { enabled?: boolean; baseUrl?: string }) => { refreshNow: () => Promise<void> };
  };

  try {
    // 1. Mount hook returning from background -> foreground (schedules 1 shared 350ms stagger timer).
    refStore.current = false;
    currentAppForeground = true;
    useTcpStatusPoller({ enabled: true, baseUrl: 'http://127.0.0.1:18404' });
    assert.equal(activeTimers.size, 1, 'Returning to foreground should hold exactly 1 pending stagger timer');

    // 2. Rapid AppState flaps (background -> active -> inactive -> active -> active) must clear
    //    the prior pending 350ms stagger timer each time so timers never stack.
    for (const nextState of ['background', 'active', 'inactive', 'active', 'active']) {
      appStateMock.currentState = nextState;
      for (const listener of [...appStateListeners]) {
        listener(nextState);
      }
    }

    assert.equal(
      activeTimers.size,
      1,
      `Rapid AppState transitions must keep at most 1 pending stagger timer (found ${activeTimers.size})`,
    );
    assert.ok(clearedTimersCount >= 3, `Prior stagger timers must be cleared before scheduling new ones (cleared=${clearedTimersCount}, scheduled=${scheduledTimersCount})`);

    // 3. Wait past 350ms stagger window: only ONE probe fires.
    await new Promise((r) => setTimeout(r, 420));
    assert.equal(probeCalls, 1, 'Only one deduplicated probe must fire after rapid transitions');
  } finally {
    capturedEffectCleanup?.();
    for (const handle of [...activeTimers]) {
      clearTimeout(handle);
      activeTimers.delete(handle);
    }
  }
});
