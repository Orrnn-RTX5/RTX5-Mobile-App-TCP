// =============================================================================
// FILE: src/features/auth/LoginAccountLaunchCover.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Pre-builds an invisible, display-only copy of the broker Login page while a
// broker list is visible on screen. The moment the user's finger presses down
// on a broker row, this hidden copy updates with that broker's name, server,
// and logo; when they release their tap, the cover reveals instantly while the
// real interactive Login modal builds on top, then disappears cleanly once the
// modal has painted.
//
// HOW IT WORKS:
// - Only builds its hidden view tree while `loginAccountLaunchCoverController`
//   is "armed" (meaning a broker list screen is currently open), and drops it
//   when that list closes to save memory.
// - Reports `markReady(broker)` after React commits so the controller never
//   accidentally flashes a stale copy belonging to the wrong broker.
// - Uses `setNativeProps` for zero-rerender opacity reveals.
// =============================================================================

import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { StyleSheet, View } from 'react-native';
import type { BrokerDirectoryResult } from '../../api/broker';
import { isDemoRegistrationEnabled } from '../../api/guestAuthentication';
import { createPublicBrokerContext } from '../../state/publicBrokerContext';
import { scheduleIdleWork } from '../../utils/startupScheduler';
import { getAuthFlowState, subscribeAuthFlow } from '../trade/authFlowState';
import { LoginAccountScreen } from './LoginAccountScreen';
import { loginAccountLaunchCoverController } from './loginAccountLaunchCoverController';
import { resolveLoginBrokerPresentation } from './loginBrokerPresentation';

// The copy is built in an idle slot shortly after a broker list appears, so
// that list's own first frames are never competing with it.
const LOGIN_ACCOUNT_COVER_BUILD_DELAY_MS = 120;
const LOGIN_ACCOUNT_COVER_IDLE_TIMEOUT_MS = 800;

// Only opacity changes on reveal. The stacking order is fixed on the host
// (see styles.hostRoot), so the reveal frame has nothing to re-sort.
const LOGIN_ACCOUNT_COVER_HIDDEN_STYLE = { opacity: 0 } as const;
const LOGIN_ACCOUNT_COVER_VISIBLE_STYLE = { opacity: 1 } as const;

// A newly selected broker has no public configuration loaded yet, which is
// how the dialog's first frame decides whether to offer a demo account.
const DEMO_ALLOWED_BEFORE_CONFIGURATION = isDemoRegistrationEnabled(null);

const ignore = () => {};

export type LoginAccountLaunchCoverProps = Readonly<{
  /** The directory the dialog resolves the selected broker's label and logo from. */
  directory: BrokerDirectoryResult | undefined;

  /** The dialog's current "Save password" choice. */
  remember: boolean;
}>;

/**
 * A pre-built, display-only copy of the broker Login page.
 *
 * It exists only while a broker list that opens the Login dialog is on
 * screen. Finger-down on a broker fills the hidden page with that broker;
 * the tap reveals it natively, the dialog appears on top of the identical
 * frame, and the copy is released underneath it.
 */
export const LoginAccountLaunchCover = memo(function LoginAccountLaunchCover({
  directory,
  remember,
}: LoginAccountLaunchCoverProps) {
  const layerRef = useRef<View>(null);
  const armed = useSyncExternalStore(
    loginAccountLaunchCoverController.subscribe,
    loginAccountLaunchCoverController.isArmed,
    loginAccountLaunchCoverController.isArmed,
  );

  const prepared = useSyncExternalStore(
    loginAccountLaunchCoverController.subscribe,
    loginAccountLaunchCoverController.getPrepared,
    loginAccountLaunchCoverController.getPrepared,
  );

  const [built, setBuilt] = useState(false);

  useEffect(() => {
    if (!armed) {
      // No broker list is on screen any more: drop the copy.
      setBuilt(false);
      return undefined;
    }

    return scheduleIdleWork(() => setBuilt(true), {
      delayMs: LOGIN_ACCOUNT_COVER_BUILD_DELAY_MS,
      timeoutMs: LOGIN_ACCOUNT_COVER_IDLE_TIMEOUT_MS,
    });
  }, [armed]);

  // Until a broker is touched the page is built for the first listed broker,
  // so the native views already exist when a finger lands.
  const broker = built ? prepared ?? directory?.selectableServers[0] ?? null : null;
  const presentation = useMemo(() => {
    if (!broker) {
      return null;
    }

    try {
      // The context the selection is about to publish. A record that cannot
      // be selected never gets a copy.
      return resolveLoginBrokerPresentation(directory, createPublicBrokerContext(broker));
    } catch {
      return null;
    }
  }, [broker, directory]);

  useLayoutEffect(() => {
    if (!built) {
      return undefined;
    }

    // Registered only while the page exists. Unregistering hides it.
    return loginAccountLaunchCoverController.registerVisualApplier((visible) => {
      layerRef.current?.setNativeProps({
        pointerEvents: visible ? 'auto' : 'none',
        style: visible ? LOGIN_ACCOUNT_COVER_VISIBLE_STYLE : LOGIN_ACCOUNT_COVER_HIDDEN_STYLE,
      });
    });
  }, [built]);

  useLayoutEffect(() => {
    // This commit holds a finished page for exactly this broker (or none).
    loginAccountLaunchCoverController.markReady(presentation ? broker : null);
  }, [broker, presentation]);

  useEffect(() => subscribeAuthFlow(() => {
    const screen = getAuthFlowState().screen;
    loginAccountLaunchCoverController.noteDialogState(screen !== 'guest' && screen !== 'ready');
  }), []);

  return (
    <View pointerEvents="box-none" style={styles.hostRoot} testID="login-account-launch-cover-host">
      <View
        ref={layerRef}
        collapsable={false}
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[styles.hostLayer, LOGIN_ACCOUNT_COVER_HIDDEN_STYLE]}
        testID="login-account-launch-cover"
      >
        {presentation ? (
          // The visible layer swallows touches; nothing inside the copy reacts.
          <View pointerEvents="none" style={styles.page}>
            <LoginAccountScreen
              preview
              variant="broker"
              brokerId={presentation.brokerId}
              brokerName={presentation.brokerName}
              serverName={presentation.serverName}
              logoUrl={presentation.logoUrl}
              identity=""
              password=""
              remember={remember}
              onIdentityChange={ignore}
              onPasswordChange={ignore}
              onRememberChange={ignore}
              busy={false}
              hydrating={false}
              disabled={false}
              demoAllowed={DEMO_ALLOWED_BEFORE_CONFIGURATION}
              onSubmit={ignore}
              onDemo={ignore}
              onBack={ignore}
              onChangeBroker={ignore}
            />
          </View>
        ) : null}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  // Above every retained root host (the highest is 50). The dialog that
  // replaces the cover is a separate native window and always draws over it.
  hostRoot: { ...StyleSheet.absoluteFillObject, elevation: 60, zIndex: 60 },
  hostLayer: { ...StyleSheet.absoluteFillObject },
  page: { flex: 1 },
});
