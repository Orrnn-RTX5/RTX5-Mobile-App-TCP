// ============================================================================
// FILE: src/features/settings/BiometricLockGate.tsx
// ============================================================================
// Enforces the user's `biometricLockEnabled` preference on cold launch and
// after genuine background transitions while signed into a broker account.
// ============================================================================

import Ionicons from '@expo/vector-icons/Ionicons';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, BackHandler, Platform, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from '../../i18n/useTranslation';
import {
  authenticateWithBiometrics,
  checkBiometricAvailability,
} from '../../services/biometricAuth';
import {
  shouldInitialLockOnLaunch,
  shouldRelockOnAppStateReturn,
} from '../../services/biometricLockPolicy';
import { useIsDarkTheme } from '../../state/themeMode';
import { useUserPreferences } from '../../state/userPreferences';
import { FastPressable } from '../../ui/components/FastPressable';
import { GDark, GLight } from '../../ui/theme/glass';
import { FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/typography';
import { useTheme } from '../../ui/theme/useTheme';

let biometricAppLocked = false;
const biometricLockListeners = new Set<() => void>();

function setBiometricAppLockedState(nextLocked: boolean): void {
  if (biometricAppLocked === nextLocked) {
    return;
  }
  biometricAppLocked = nextLocked;
  biometricLockListeners.forEach((listener) => listener());
}

/** Synchronous check for whether the BiometricLockGate overlay or privacy curtain is active. */
export function isBiometricAppLocked(): boolean {
  return biometricAppLocked;
}

/** Subscribe to BiometricLockGate lock/curtain state transitions. */
export function subscribeBiometricAppLocked(listener: () => void): () => void {
  biometricLockListeners.add(listener);
  return () => {
    biometricLockListeners.delete(listener);
  };
}

/** Test-only helper to deterministically set lock state in unit tests. */
export function __setBiometricAppLockedForTests(nextLocked: boolean): void {
  setBiometricAppLockedState(nextLocked);
}

export function BiometricLockGate() {
  const biometricLockEnabled = useUserPreferences((s) => s.biometricLockEnabled);
  const isLoggedIn = useUserPreferences((s) => s.isLoggedIn);

  // Zero-cost Frame-0 fast-path: skip theme/translation hooks and AppState listeners
  // completely when biometric lock is disabled or user is signed out.
  if (!biometricLockEnabled || !isLoggedIn) {
    return null;
  }

  return (
    <BiometricLockGateActive
      biometricLockEnabled={biometricLockEnabled}
      isLoggedIn={isLoggedIn}
    />
  );
}

function BiometricLockGateActive({
  biometricLockEnabled,
  isLoggedIn,
}: {
  biometricLockEnabled: boolean;
  isLoggedIn: boolean;
}) {
  const T = useTheme();
  const isDark = useIsDarkTheme();
  const insets = useSafeAreaInsets();
  const { t } = useTranslation();

  const [locked, setLocked] = useState<boolean>(() =>
    shouldInitialLockOnLaunch(biometricLockEnabled, isLoggedIn),
  );
  const [privacyCurtainVisible, setPrivacyCurtainVisible] = useState<boolean>(false);
  const [authenticating, setAuthenticating] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  const lockedRef = useRef(locked);
  lockedRef.current = locked;
  const unlockInProgressRef = useRef(false);
  const prevAppStateRef = useRef<string>(AppState.currentState);
  const backgroundedAtRef = useRef<number | null>(null);
  const initialPromptTriggeredRef = useRef(false);

  // Sync external lock-state subscribers (e.g. ShakeToReportBugHost) and clear on unmount.
  useEffect(() => {
    setBiometricAppLockedState(locked || privacyCurtainVisible);
  }, [locked, privacyCurtainVisible]);

  useEffect(() => () => {
    setBiometricAppLockedState(false);
  }, []);

  // Block Android hardware Back button while locked or privacy curtain is covering the app.
  useEffect(() => {
    if (Platform.OS !== 'android' || (!locked && !privacyCurtainVisible)) {
      return undefined;
    }
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => true);
    return () => {
      subscription.remove();
    };
  }, [locked, privacyCurtainVisible]);

  const attemptUnlock = useCallback(async () => {
    if (unlockInProgressRef.current) {
      return;
    }

    unlockInProgressRef.current = true;
    setAuthenticating(true);
    setErrorMessage('');

    try {
      const availability = await checkBiometricAvailability();
      if (!availability.available || !availability.enrolled) {
        // Biometrics were removed or disabled at OS level; never strand the user.
        lockedRef.current = false;
        setLocked(false);
        setPrivacyCurtainVisible(false);
        setBiometricAppLockedState(false);
        return;
      }

      const authResult = await authenticateWithBiometrics({
        promptMessage: t('Unlock RTX5'),
        cancelLabel: t('Cancel'),
        fallbackLabel: Platform.OS === 'ios' ? t('Use Passcode') : undefined,
      });

      if (authResult.success) {
        lockedRef.current = false;
        setLocked(false);
        setPrivacyCurtainVisible(false);
        setErrorMessage('');
        setBiometricAppLockedState(false);
        return;
      }

      setErrorMessage(authResult.message || t('Biometric verification required to continue.'));
    } catch {
      setErrorMessage(t('Unable to complete biometric unlock. Tap to retry.'));
    } finally {
      unlockInProgressRef.current = false;
      setAuthenticating(false);
    }
  }, [t]);

  // Keep lock state cleared if user disables the preference or logs out.
  useEffect(() => {
    if (!biometricLockEnabled || !isLoggedIn) {
      lockedRef.current = false;
      setLocked(false);
      setPrivacyCurtainVisible(false);
      setBiometricAppLockedState(false);
      setErrorMessage('');
      initialPromptTriggeredRef.current = false;
      return;
    }

    if (!initialPromptTriggeredRef.current && shouldInitialLockOnLaunch(biometricLockEnabled, isLoggedIn)) {
      initialPromptTriggeredRef.current = true;
      lockedRef.current = true;
      setLocked(true);
      setBiometricAppLockedState(true);
      void attemptUnlock();
    }
  }, [attemptUnlock, biometricLockEnabled, isLoggedIn]);

  // Show an OS app-switcher privacy curtain on inactive/background and re-engage
  // biometric lock when returning from genuine OS background if preference is enabled.
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      const prevState = prevAppStateRef.current;
      prevAppStateRef.current = nextState;

      if (nextState === 'inactive' || nextState === 'background') {
        if (nextState === 'background' && backgroundedAtRef.current === null) {
          backgroundedAtRef.current = Date.now();
        }
        if (biometricLockEnabled && isLoggedIn && !lockedRef.current) {
          setPrivacyCurtainVisible(true);
          setBiometricAppLockedState(true);
        }
        return;
      }

      if (nextState === 'active') {
        const backgroundedAtMs = backgroundedAtRef.current;
        backgroundedAtRef.current = null;

        if (
          shouldRelockOnAppStateReturn({
            biometricLockEnabled,
            isLoggedIn,
            prevAppState: prevState,
            nextAppState: nextState,
            unlockInProgress: unlockInProgressRef.current,
            backgroundedAtMs,
            nowMs: Date.now(),
          })
        ) {
          lockedRef.current = true;
          setLocked(true);
          setPrivacyCurtainVisible(false);
          setBiometricAppLockedState(true);
          setErrorMessage('');
          void attemptUnlock();
          return;
        }

        setPrivacyCurtainVisible(false);
        if (!lockedRef.current) {
          setBiometricAppLockedState(false);
        }
      }
    });

    return () => {
      subscription.remove();
    };
  }, [attemptUnlock, biometricLockEnabled, isLoggedIn]);

  if (!locked && !privacyCurtainVisible) {
    return null;
  }

  const bgColor = isDark ? (GDark.bg ?? '#0A0C10') : (GLight.bg ?? '#F8FAFC');
  const cardBg = isDark ? '#181C24' : '#FFFFFF';
  const borderColor = isDark ? 'rgba(255,255,255,0.1)' : 'rgba(15,23,42,0.08)';
  const accent = T.accent ?? (isDark ? '#347DFF' : '#2563EB');
  const overlaySafeStyle = {
    backgroundColor: bgColor,
    paddingTop: Math.max(insets.top, 16),
    paddingBottom: Math.max(insets.bottom, 16),
    paddingLeft: 24 + Math.max(insets.left, 0),
    paddingRight: 24 + Math.max(insets.right, 0),
  };

  if (!locked && privacyCurtainVisible) {
    return (
      <View
        testID="biometric-privacy-curtain"
        style={[styles.overlay, overlaySafeStyle]}
        accessibilityViewIsModal
      >
        <View style={[styles.iconCircle, { borderColor }]}>
          <Ionicons name="shield-checkmark-outline" size={34} color={accent} />
        </View>
        <Text style={[styles.title, { color: T.text }]}>{t('RTX5 Protected')}</Text>
      </View>
    );
  }

  return (
    <View
      testID="biometric-lock-gate-overlay"
      style={[styles.overlay, overlaySafeStyle]}
      accessibilityViewIsModal
    >
      <View style={[styles.card, { backgroundColor: cardBg, borderColor }]}>
        <View style={[styles.iconCircle, { borderColor }]}>
          <Ionicons name="finger-print-outline" size={34} color={accent} />
        </View>
        <Text style={[styles.title, { color: T.text }]}>{t('RTX5 Locked')}</Text>
        <Text style={[styles.subtitle, { color: T.textMuted }]}>
          {t('Verify your identity with Face ID or fingerprint to unlock your trading session.')}
        </Text>

        {errorMessage ? (
          <Text style={[styles.errorText, { color: T.down }]}>{errorMessage}</Text>
        ) : null}

        <FastPressable
          onPress={() => { void attemptUnlock(); }}
          disabled={authenticating}
          latencyLabel="biometric.gate.unlock"
          style={[styles.unlockBtn, { backgroundColor: accent }, authenticating && styles.unlockBtnBusy]}
          accessibilityRole="button"
          accessibilityLabel={t('Unlock RTX5')}
        >
          {authenticating ? (
            <ActivityIndicator size="small" color="#FFFFFF" />
          ) : (
            <>
              <Ionicons name="lock-open-outline" size={18} color="#FFFFFF" />
              <Text style={styles.unlockBtnText}>{t('Unlock')}</Text>
            </>
          )}
        </FastPressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFillObject,
    zIndex: 9999,
    elevation: 999,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
  },
  card: {
    width: '100%',
    maxWidth: 360,
    borderRadius: 20,
    borderWidth: 1,
    paddingHorizontal: 22,
    paddingVertical: 26,
    alignItems: 'center',
    gap: 12,
  },
  iconCircle: {
    width: 68,
    height: 68,
    borderRadius: 34,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(52, 125, 255, 0.12)',
    marginBottom: 4,
  },
  title: {
    fontSize: FONT_SIZE.xl,
    fontWeight: FONT_WEIGHT.uiSemibold,
    textAlign: 'center',
  },
  subtitle: {
    fontSize: FONT_SIZE.md,
    textAlign: 'center',
    lineHeight: 20,
  },
  errorText: {
    fontSize: FONT_SIZE.sm,
    textAlign: 'center',
  },
  unlockBtn: {
    marginTop: 6,
    width: '100%',
    minHeight: 46,
    paddingVertical: 10,
    paddingHorizontal: 16,
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  unlockBtnBusy: {
    opacity: 0.7,
  },
  unlockBtnText: {
    color: '#FFFFFF',
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.uiSemibold,
  },
});
