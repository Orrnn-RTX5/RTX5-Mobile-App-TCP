// =============================================================================
// FILE: src/ui/components/OtaSafeRecoveryScreen.tsx
// PURPOSE: Ultra-minimal, self-contained Safe Recovery UI displayed whenever
//   RTX5 detects a startup crash loop, module-load failure, or fatal JS crash.
//
// DEPENDENCY DISCIPLINE:
//   Uses ONLY core `react` + `react-native` primitives (`View`, `Text`,
//   `Pressable`, `ActivityIndicator`, `ScrollView`, `StyleSheet`, `AppState`)
//   plus `expo-splash-screen` and `otaCrashRecovery`. Zero dependency on
//   Zustand, React Query, SafeAreaProvider, Ionicons, FastPressable,
//   Reanimated, i18n, or Expo Router so a broken app bundle can NEVER prevent
//   this screen from downloading and installing the fixed OTA update.
// =============================================================================

import React, { useEffect, useSyncExternalStore } from 'react';
import {
  ActivityIndicator,
  AppState,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import * as SplashScreen from 'expo-splash-screen';
import { FONT_SIZE, FONT_WEIGHT } from '../theme/typography';
import {
  dismissOtaSafeRecoveryAndContinue,
  getOtaRecoverySnapshot,
  runOtaRecoveryUpdate,
  subscribeOtaRecovery,
} from '../../utils/otaCrashRecovery';

export function OtaSafeRecoveryScreen() {
  const recovery = useSyncExternalStore(
    subscribeOtaRecovery,
    getOtaRecoverySnapshot,
    getOtaRecoverySnapshot,
  );

  // Immediately lift any static OS splash screen or Frame-0 boot splash overlay
  // so the user always sees the recovery UI cleanly.
  useEffect(() => {
    void SplashScreen.hideAsync().catch(() => undefined);
    try {
      const notifyReady = (globalThis as Record<string, unknown>).__rtx5NotifyAppReady;
      if (typeof notifyReady === 'function') {
        notifyReady();
      }
    } catch {
      // Ignore splash overlay dismissal errors.
    }
  }, []);

  // Automatically re-check XPrem when the user returns to the foreground after
  // a prior 'error' or 'no-update' outcome (e.g. once a fix is published).
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState !== 'active') return;
      const current = getOtaRecoverySnapshot();
      if (current.active && (current.phase === 'error' || current.phase === 'no-update')) {
        void runOtaRecoveryUpdate();
      }
    });
    return () => subscription.remove();
  }, []);

  // Lazily subscribe to NetInfo so regaining connectivity after an offline check
  // automatically pulls and installs the fixed OTA update.
  useEffect(() => {
    let active = true;
    let unsubscribe: (() => void) | null = null;

    void import('@react-native-community/netinfo')
      .then((mod) => {
        if (!active) return;
        const netInfo = mod.default;
        if (typeof netInfo?.addEventListener !== 'function') return;
        unsubscribe = netInfo.addEventListener((state) => {
          const isOnline = Boolean(state.isConnected && state.isInternetReachable !== false);
          if (!isOnline) return;
          const current = getOtaRecoverySnapshot();
          if (current.active && current.phase === 'error') {
            void runOtaRecoveryUpdate();
          }
        });
      })
      .catch(() => undefined);

    return () => {
      active = false;
      try {
        unsubscribe?.();
      } catch {
        // Ignore NetInfo cleanup errors.
      }
    };
  }, []);

  const isBusy =
    recovery.phase === 'checking' ||
    recovery.phase === 'downloading' ||
    recovery.phase === 'restarting';

  const headline =
    recovery.phase === 'downloading'
      ? 'Installing App Fix'
      : recovery.phase === 'restarting'
        ? 'Restarting RTX5'
        : recovery.phase === 'checking'
          ? 'Recovering RTX5'
          : 'Startup Issue Detected';

  const primaryLabel =
    recovery.phase === 'checking'
      ? 'Checking for update...'
      : recovery.phase === 'downloading'
        ? 'Downloading update...'
        : recovery.phase === 'restarting'
          ? 'Restarting...'
          : recovery.phase === 'no-update'
            ? 'Check Again'
            : 'Check & Install Fix';

  return (
    <View style={styles.root}>
      <ScrollView
        contentContainerStyle={styles.container}
        keyboardShouldPersistTaps="always"
        canCancelContentTouches={Platform.OS === 'ios'}
        bounces={false}
      >
        <View style={styles.card}>
          <View style={styles.badge}>
            <Text style={styles.badgeText}>RTX5 SAFE RECOVERY</Text>
          </View>

          <Text style={styles.title}>{headline}</Text>

          <Text style={styles.subtitle}>
            Your trading positions and account remain safe on the server. RTX5 is checking for the latest update fix automatically.
          </Text>

          {isBusy ? (
            <View style={styles.progressRow}>
              <ActivityIndicator color="#38BDF8" size="small" />
              <Text style={styles.statusText}>
                {recovery.statusMessage ?? 'Checking for update fix...'}
              </Text>
            </View>
          ) : recovery.statusMessage ? (
            <Text
              style={[
                styles.statusBox,
                recovery.phase === 'error' ? styles.statusBoxError : styles.statusBoxInfo,
              ]}
            >
              {recovery.statusMessage}
            </Text>
          ) : null}

          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: isBusy, busy: isBusy }}
            disabled={isBusy}
            hitSlop={12}
            onPress={() => {
              void runOtaRecoveryUpdate();
            }}
            style={({ pressed }) => [
              styles.primaryButton,
              isBusy ? styles.buttonDisabled : null,
              pressed && !isBusy ? styles.buttonPressed : null,
            ]}
          >
            <Text style={styles.primaryButtonText}>{primaryLabel}</Text>
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled: isBusy }}
            disabled={isBusy}
            hitSlop={12}
            onPress={dismissOtaSafeRecoveryAndContinue}
            style={({ pressed }) => [
              styles.secondaryButton,
              isBusy ? styles.buttonDisabled : null,
              pressed && !isBusy ? styles.buttonPressed : null,
            ]}
          >
            <Text style={styles.secondaryButtonText}>Try Opening App</Text>
          </Pressable>
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#0a0c10',
    paddingTop: Platform.OS === 'ios' ? 48 : 28,
    paddingBottom: Platform.OS === 'ios' ? 32 : 20,
  },
  container: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
    paddingVertical: 24,
  },
  card: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: '#131722',
    borderRadius: 20,
    borderWidth: 1,
    borderColor: '#252C3D',
    padding: 24,
    alignItems: 'center',
  },
  badge: {
    backgroundColor: 'rgba(56, 189, 248, 0.14)',
    borderColor: 'rgba(56, 189, 248, 0.35)',
    borderWidth: 1,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 5,
    marginBottom: 16,
  },
  badgeText: {
    color: '#38BDF8',
    fontSize: FONT_SIZE.xs,
    fontWeight: FONT_WEIGHT.uiSemibold,
    letterSpacing: 1,
  },
  title: {
    color: '#F8FAFC',
    fontSize: FONT_SIZE.heading,
    fontWeight: FONT_WEIGHT.uiSemibold,
    textAlign: 'center',
    marginBottom: 10,
  },
  subtitle: {
    color: '#94A3B8',
    fontSize: FONT_SIZE.base,
    fontWeight: FONT_WEIGHT.regular,
    lineHeight: 20,
    textAlign: 'center',
    marginBottom: 20,
  },
  progressRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    backgroundColor: 'rgba(56, 189, 248, 0.08)',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    width: '100%',
    marginBottom: 20,
  },
  statusText: {
    color: '#E2E8F0',
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.regular,
    lineHeight: 18,
    flexShrink: 1,
  },
  statusBox: {
    width: '100%',
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.regular,
    lineHeight: 18,
    textAlign: 'center',
    marginBottom: 20,
    overflow: 'hidden',
  },
  statusBoxInfo: {
    backgroundColor: 'rgba(148, 163, 184, 0.12)',
    color: '#CBD5E1',
  },
  statusBoxError: {
    backgroundColor: 'rgba(248, 113, 113, 0.14)',
    color: '#FCA5A5',
  },
  primaryButton: {
    width: '100%',
    minHeight: 50,
    borderRadius: 999,
    backgroundColor: '#0EA5E9',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
    paddingVertical: 14,
    marginBottom: 12,
  },
  secondaryButton: {
    width: '100%',
    minHeight: 48,
    borderRadius: 999,
    backgroundColor: '#1E293B',
    borderWidth: 1,
    borderColor: '#334155',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  primaryButtonText: {
    color: '#FFFFFF',
    fontSize: FONT_SIZE.lg,
    fontWeight: FONT_WEIGHT.uiSemibold,
  },
  secondaryButtonText: {
    color: '#CBD5E1',
    fontSize: FONT_SIZE.base,
    fontWeight: FONT_WEIGHT.uiSemibold,
  },
  buttonDisabled: {
    opacity: 0.6,
  },
  buttonPressed: {
    opacity: 0.85,
  },
});
