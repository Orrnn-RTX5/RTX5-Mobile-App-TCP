// =============================================================================
// FILE: src/features/auth/DemoAccountLaunchCover.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Pre-builds an invisible, display-only copy of the Demo Account signup screen
// while the app is sitting idle. When the user taps "New Account", the app can
// flip this pre-built copy to visible in the exact same frame (via native
// opacity) while the real interactive modal dialog mounts on top — making the
// screen feel instant instead of taking ~300ms to appear.
//
// HOW IT WORKS:
// - Waits for an idle window after startup (or after a theme/broker change)
//   before mounting the hidden preview, so it never slows down user taps.
// - Uses `useDeferredValue` so background broker updates re-render the hidden
//   copy at low priority.
// - Registers a native `setNativeProps` toggle with
//   `demoAccountLaunchCoverController` so showing/hiding skips a React render.
// - Hides automatically if the auth flow leaves the `'demo'` screen.
//
// WORDS USED:
// - Idle slot (`scheduleIdleWork`): Running low-priority background work only
//   when the phone isn't busy handling animations or user touches.
// - `setNativeProps`: Updating a native view's style (like opacity) directly
//   without waiting for React to re-render the whole component tree.
// =============================================================================

import { memo, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { StyleSheet, View } from 'react-native';
import { useThemeModeState } from '../../state/themeMode';
import { useUserPreferences } from '../../state/userPreferences';
import type { ThemeMode } from '../../state/userPreferences/types';
import { registerMemoryPressureListener } from '../../utils/memoryPressure';
import { scheduleIdleWork } from '../../utils/startupScheduler';
import { isStartupBackgroundWorkAllowed, subscribeStartupBackgroundWork } from '../../utils/startupWorkGate';
import { getAuthFlowState, subscribeAuthFlow } from '../trade/authFlowState';
import { DemoAccountScreen } from './DemoAccountScreen';
import type { DemoBrokerOption } from './demoBrokerOptions';
import { demoAccountLaunchCoverController } from './demoAccountLaunchCoverController';

// The copy is always built in an idle slot: well after startup the first time,
// and again after it was dropped (theme change, broker change). It is never
// built or re-themed inside the interaction that made it stale.
const DEMO_ACCOUNT_COVER_BUILD_DELAY_MS = 3000;
const DEMO_ACCOUNT_COVER_REBUILD_DELAY_MS = 1200;
const DEMO_ACCOUNT_COVER_IDLE_TIMEOUT_MS = 2000;

// Only opacity changes on reveal. The stacking order is fixed on the host
// (see styles.hostRoot), so the reveal frame has nothing to re-sort.
const DEMO_ACCOUNT_COVER_HIDDEN_STYLE = { opacity: 0 } as const;
const DEMO_ACCOUNT_COVER_VISIBLE_STYLE = { opacity: 1 } as const;

const ignore = () => {};

// The hidden form re-renders only when the values it shows change.
const DemoAccountPreview = memo(DemoAccountScreen);

// Props mirrored from the real Demo Account dialog so the pre-built cover
// looks pixel-identical to the dialog's very first frame.
export type DemoAccountLaunchCoverProps = Readonly<{
  /** A direct demo entry would open the form (a verified broker is selected). */
  available: boolean;
  brokerId: string;
  brokerName: string;
  brokerOptions: readonly DemoBrokerOption[];
  leverage?: number;
  initialBalance?: number | string;
  currency?: string;
  error?: string;
  retryMessage?: string;
  termsUrl?: unknown;
  privacyUrl?: unknown;
  recoveryUrl?: unknown;
}>;

/**
 * A pre-built, display-only copy of the Demo Account page.
 *
 * It is revealed natively in the tap that opens the demo form, so "New
 * Account" responds like the retained Settings destinations. The props mirror
 * what the dialog passes on its first render, so the dialog appears on top of
 * an identical frame and the cover is then released underneath it.
 */
export const DemoAccountLaunchCover = memo(function DemoAccountLaunchCover({
  available,
  brokerId,
  brokerName,
  brokerOptions,
  leverage,
  initialBalance,
  currency,
  error,
  retryMessage,
  termsUrl,
  privacyUrl,
  recoveryUrl,
}: DemoAccountLaunchCoverProps) {
  const layerRef = useRef<View>(null);
  const hasBuiltOnceRef = useRef(false);
  const retainedThemeMode = useThemeModeState((state) => state.retainedThemeMode);
  const isLoggedIn = useUserPreferences((state) => state.isLoggedIn);
  const backgroundWorkAllowed = useSyncExternalStore(
    subscribeStartupBackgroundWork,
    isStartupBackgroundWorkAllowed,
    isStartupBackgroundWorkAllowed,
  );

  // The theme the mounted copy was built for; null while no copy exists.
  const [builtThemeMode, setBuiltThemeMode] = useState<ThemeMode | null>(null);
  const built = available && builtThemeMode !== null && builtThemeMode === retainedThemeMode;

  // Picking another broker changes these values in the same turn that
  // builds the Login dialog. The hidden copy follows afterwards at low
  // priority instead of adding a whole form re-render to that tap.
  const liveValues = useMemo(
    () => ({ brokerId, brokerName, brokerOptions, leverage, initialBalance, currency, error, retryMessage, termsUrl, privacyUrl, recoveryUrl }),
    [brokerId, brokerName, brokerOptions, leverage, initialBalance, currency, error, retryMessage, termsUrl, privacyUrl, recoveryUrl],
  );

  const shown = useDeferredValue(liveValues);

  useEffect(() => {
    // A stale copy is dropped (it is already unmounted by `built`), and the
    // next one goes through the idle build below. Without this, switching the
    // theme back or re-selecting a broker would mount a whole form inside
    // that very interaction.
    if (builtThemeMode !== null && !built) {
      setBuiltThemeMode(null);
    }
  }, [built, builtThemeMode]);

  useEffect(() => {
    if (!available || builtThemeMode !== null) {
      return undefined;
    }

    if (!backgroundWorkAllowed || isLoggedIn) {
      return undefined;
    }

    let cancelled = false;
    const build = () => {
      if (cancelled) {
        return;
      }

      if (!isStartupBackgroundWorkAllowed()) {
        // Authentication is open or the app is in the background: yield without
        // arming a retry timer; `subscribeStartupBackgroundWork` will re-run this
        // effect once background work is allowed again.
        return;
      }

      // Authenticated users never need a pre-built guest demo signup form pinned in RAM.
      if (useUserPreferences.getState().isLoggedIn) {
        return;
      }

      hasBuiltOnceRef.current = true;
      setBuiltThemeMode(useThemeModeState.getState().retainedThemeMode);
    };

    const cancelIdle = scheduleIdleWork(build, {
      delayMs: hasBuiltOnceRef.current
        ? DEMO_ACCOUNT_COVER_REBUILD_DELAY_MS
        : DEMO_ACCOUNT_COVER_BUILD_DELAY_MS,
      timeoutMs: DEMO_ACCOUNT_COVER_IDLE_TIMEOUT_MS,
    });

    return () => {
      cancelled = true;
      cancelIdle();
    };
  }, [available, backgroundWorkAllowed, builtThemeMode, isLoggedIn]);

  useLayoutEffect(() => {
    if (!built) {
      return undefined;
    }

    // Registered only while a finished copy exists, so a tap can never reveal
    // an empty layer. Unregistering hides it.
    return demoAccountLaunchCoverController.registerVisualApplier((visible) => {
      layerRef.current?.setNativeProps({
        pointerEvents: visible ? 'auto' : 'none',
        style: visible ? DEMO_ACCOUNT_COVER_VISIBLE_STYLE : DEMO_ACCOUNT_COVER_HIDDEN_STYLE,
      });
    });
  }, [built]);

  useEffect(() => {
    if (isLoggedIn && builtThemeMode !== null) {
      setBuiltThemeMode(null);
    }
  }, [builtThemeMode, isLoggedIn]);

  useEffect(() => registerMemoryPressureListener(() => {
    setBuiltThemeMode(null);
  }), []);

  useEffect(() => subscribeAuthFlow(() => {
    // The cover only bridges the gap until the demo dialog is on screen. Any
    // other outcome (dismissed, cancelled, another form) removes it at once.
    if (getAuthFlowState().screen !== 'demo') {
      demoAccountLaunchCoverController.hide();
    }
  }), []);

  return (
    <View pointerEvents="box-none" style={styles.hostRoot} testID="demo-account-launch-cover-host">
      <View
        ref={layerRef}
        collapsable={false}
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[styles.hostLayer, DEMO_ACCOUNT_COVER_HIDDEN_STYLE]}
        testID="demo-account-launch-cover"
      >
        {built ? (
          <DemoAccountPreview
            preview
            name=""
            email=""
            phone=""
            investorPassword=""
            password=""
            confirmation=""
            onNameChange={ignore}
            onEmailChange={ignore}
            onPhoneChange={ignore}
            onPasswordChange={ignore}
            onConfirmationChange={ignore}
            onInvestorPasswordChange={ignore}
            brokerName={shown.brokerName}
            leverage={shown.leverage}
            brokerId={shown.brokerId}
            brokerOptions={shown.brokerOptions}
            initialBalance={shown.initialBalance}
            currency={shown.currency}
            onSelectBroker={ignore}
            error={shown.error}
            retryMessage={shown.retryMessage}
            busy={false}
            hydrating={false}
            disabled={false}
            termsUrl={shown.termsUrl}
            privacyUrl={shown.privacyUrl}
            recoveryUrl={shown.recoveryUrl}
            onSubmit={ignore}
            onBack={ignore}
            onLogin={ignore}
            onChangeBroker={ignore}
          />
        ) : null}
      </View>
    </View>
  );
});

// Full-screen overlay positioning for the hidden cover layer.
const styles = StyleSheet.create({
  // Above every retained root host (the highest is 50). The dialog that
  // replaces the cover is a separate native window and always draws over it.
  hostRoot: { ...StyleSheet.absoluteFillObject, elevation: 60, zIndex: 60 },
  hostLayer: { ...StyleSheet.absoluteFillObject },
});
