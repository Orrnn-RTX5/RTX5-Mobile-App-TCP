// ============================================================================
// FILE: src/features/settings/SecuritySettingsScreen.tsx
// ============================================================================
//
// WHAT THIS FILE DOES:
//   Implements the Mobile Security Settings screen (`Settings -> Security`),
//   wiring `userPreferences.biometricLockEnabled` and `src/services/biometricAuth.ts`
//   with real device capability status and verification before enabling lock, plus
//   live push-registration capability status from `src/services/pushRegistration.ts`.
// ============================================================================

import Ionicons from '@expo/vector-icons/Ionicons';
import { useIsFocused } from '@react-navigation/native';
import { router } from 'expo-router';
import React, { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Platform, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import QRCode from 'react-native-qrcode-svg';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  disableTraderTotp,
  enrollTraderTotp,
  redactTotpEnrollSecrets,
  sanitizeTotpCode,
  verifyTraderTotp,
  type TotpEnrollResponse,
} from '../../api/auth2fa';
import { useTranslation } from '../../i18n/useTranslation';
import {
  authenticateWithBiometrics,
  checkBiometricAvailability,
  type BiometricAvailability,
  type BiometricKind,
} from '../../services/biometricAuth';
import {
  getOrCreateRtxDeviceId,
  getPushTokenAdapter,
  type PushTokenResult,
} from '../../services/pushRegistration';
import { useIsDarkTheme } from '../../state/themeMode';
import { resolveTradingLoginString } from '../../state/tradingLogin';
import { useUserPreferences } from '../../state/userPreferences';
import { FastPressable } from '../../ui/components/FastPressable';
import { Screen } from '../../ui/components/Screen';
import { hideSidebarDestination } from '../../ui/components/sidebarDestinationHostController';
import { GLight, type ThemeColors } from '../../ui/theme/glass';
import { FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/typography';
import { useTheme } from '../../ui/theme/useTheme';
import { safeRouterBack } from '../../utils/navigation';

const formatBiometricKind = (kind: BiometricKind): string => {
  switch (kind) {
    case 'facial':
      return 'Face ID';
    case 'fingerprint':
      return 'Fingerprint';
    case 'iris':
      return 'Iris';
  }
};

export function describeBiometricCapability(
  availability: BiometricAvailability | null,
  t: (key: string) => string,
): { ready: boolean; label: string; detail: string } {
  if (!availability) {
    return {
      ready: false,
      label: t('Checking...'),
      detail: t('Checking device biometric capability.'),
    };
  }

  if (availability.available && availability.enrolled) {
    const types = availability.supportedTypes.map(formatBiometricKind).join(', ');
    return {
      ready: true,
      label: types ? `${t('Available')} (${types})` : t('Available'),
      detail: t('Require device biometrics before unlocking trading access.'),
    };
  }

  if (availability.reason === 'expo_local_authentication_not_installed') {
    return {
      ready: false,
      label: t('Unavailable on this build'),
      detail: t('Biometric module (expo-local-authentication) is not installed in this build.'),
    };
  }

  if (availability.reason === 'not_enrolled' || (availability.available && !availability.enrolled)) {
    return {
      ready: false,
      label: t('Not enrolled'),
      detail: t('Enroll Face ID or Fingerprint in your device settings to enable biometric lock.'),
    };
  }

  return {
    ready: false,
    label: t('Unsupported'),
    detail: t('Biometric hardware is unavailable on this device.'),
  };
}

export function SecuritySettingsScreen() {
  const isScreenFocused = useIsFocused();
  return <SecuritySettingsScreenInner isScreenFocused={isScreenFocused} />;
}

export const SecuritySettingsScreenInner = memo(function SecuritySettingsScreenInner({
  isScreenFocused,
}: {
  isScreenFocused: boolean;
}) {
  const T = useTheme({ active: isScreenFocused });
  const isDark = useIsDarkTheme({ active: isScreenFocused });
  const insets = useSafeAreaInsets();
  const { t } = useTranslation();

  const biometricLockEnabled = useUserPreferences((s) => s.biometricLockEnabled);
  const setBiometricLockEnabled = useUserPreferences((s) => s.setBiometricLockEnabled);

  const [availability, setAvailability] = useState<BiometricAvailability | null>(null);
  const [pushTokenStatus, setPushTokenStatus] = useState<PushTokenResult | null>(null);
  const [deviceId, setDeviceId] = useState<string>('');
  const [toggling, setToggling] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const styles = useMemo(
    () => makeSecurityStyles(T, isDark, insets.top, insets.bottom),
    [T, isDark, insets.top, insets.bottom],
  );

  useEffect(() => {
    if (!isScreenFocused) {
      return undefined;
    }

    let cancelled = false;

    void checkBiometricAvailability()
      .then((nextAvailability) => {
        if (!cancelled) {
          setAvailability(nextAvailability);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setAvailability({
            available: false,
            enrolled: false,
            supportedTypes: [],
            reason: 'unsupported',
          });
        }
      });

    void getPushTokenAdapter()
      .getPushToken()
      .then((result) => {
        if (!cancelled) {
          setPushTokenStatus(result);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setPushTokenStatus({
            available: false,
            reason: 'unavailable',
          });
        }
      });

    void getOrCreateRtxDeviceId()
      .then((id) => {
        if (!cancelled) {
          setDeviceId(id);
        }
      })
      .catch(() => undefined);

    return () => {
      cancelled = true;
    };
  }, [isScreenFocused]);

  const capability = useMemo(
    () => describeBiometricCapability(availability, t),
    [availability, t],
  );

  const handleBack = useCallback(() => {
    if (hideSidebarDestination()) {
      return;
    }
    safeRouterBack(router, '/(tabs)/settings');
  }, []);

  const handleToggleBiometricLock = useCallback(async (nextEnabled: boolean) => {
    if (toggling) return;
    setStatusMessage(null);

    if (!nextEnabled) {
      setBiometricLockEnabled(false);
      return;
    }

    setToggling(true);
    try {
      const latestAvailability = await checkBiometricAvailability();
      setAvailability(latestAvailability);

      if (!latestAvailability.available || !latestAvailability.enrolled) {
        const described = describeBiometricCapability(latestAvailability, t);
        setStatusMessage(described.detail);
        Alert.alert(t('Biometric Lock'), described.detail);
        return;
      }

      const authResult = await authenticateWithBiometrics({
        promptMessage: t('Confirm biometrics to enable lock'),
        cancelLabel: t('Cancel'),
      });

      if (!authResult.success) {
        const message = authResult.message || t('Biometric verification did not succeed.');
        setStatusMessage(message);
        return;
      }

      setBiometricLockEnabled(true);
    } finally {
      setToggling(false);
    }
  }, [setBiometricLockEnabled, t, toggling]);

  const brokerId = useUserPreferences((s) => s.brokerId);
  const accountLogin = resolveTradingLoginString();
  const isLoggedIn = useUserPreferences((s) => s.isLoggedIn);
  const [totpEnabled, setTotpEnabled] = useState(false);
  const [totpSetup, setTotpSetup] = useState<TotpEnrollResponse | null>(null);
  const [totpSecretVisible, setTotpSecretVisible] = useState(false);
  const [totpCodeInput, setTotpCodeInput] = useState('');
  const [totpDisableCodeInput, setTotpDisableCodeInput] = useState('');
  const [totpBusy, setTotpBusy] = useState<'enroll' | 'verify' | 'disable' | null>(null);
  const [totpMessage, setTotpMessage] = useState<string | null>(null);
  const [totpError, setTotpError] = useState<string | null>(null);

  useEffect(() => {
    if (!isScreenFocused) {
      setTotpSecretVisible(false);
    }
  }, [isScreenFocused]);

  const handleEnrollTotp = useCallback(async () => {
    if (!isLoggedIn) {
      setTotpError(t('Sign in to a trading account to configure two-factor authentication.'));
      return;
    }
    setTotpError(null);
    setTotpMessage(null);
    setTotpBusy('enroll');
    try {
      const setup = await enrollTraderTotp({
        broker_id: brokerId || undefined,
        account_name: accountLogin ? String(accountLogin) : undefined,
      });
      setTotpSetup(setup);
      setTotpEnabled(setup.enabled);
      setTotpSecretVisible(false);
      setTotpCodeInput('');
      setTotpMessage(t('Scan the QR code in your authenticator app, then enter the 6-digit code to verify.'));
    } catch (error) {
      setTotpError(error instanceof Error ? error.message : t('Unable to start 2FA enrollment.'));
    } finally {
      setTotpBusy(null);
    }
  }, [accountLogin, brokerId, isLoggedIn, t]);

  const handleVerifyTotp = useCallback(async () => {
    const code = sanitizeTotpCode(totpCodeInput);
    if (code.length < 6) {
      setTotpError(t('Enter the 6-digit code from your authenticator app.'));
      return;
    }
    setTotpError(null);
    setTotpMessage(null);
    setTotpBusy('verify');
    try {
      const result = await verifyTraderTotp({
        broker_id: brokerId || undefined,
        code,
      });
      if (result.verified || result.enabled) {
        setTotpEnabled(true);
        // Redact setup secret and recovery codes from memory immediately after verification completes.
        setTotpSetup(redactTotpEnrollSecrets());
        setTotpSecretVisible(false);
        setTotpCodeInput('');
        setTotpMessage(t('Two-factor authenticator is verified and active. Setup secret has been cleared.'));
      } else {
        setTotpError(t('Authenticator verification did not succeed.'));
      }
    } catch (error) {
      setTotpError(error instanceof Error ? error.message : t('Verification failed.'));
    } finally {
      setTotpBusy(null);
    }
  }, [brokerId, t, totpCodeInput]);

  const handleDisableTotp = useCallback(async () => {
    setTotpError(null);
    setTotpMessage(null);
    setTotpBusy('disable');
    try {
      const code = sanitizeTotpCode(totpDisableCodeInput);
      const result = await disableTraderTotp({
        broker_id: brokerId || undefined,
        ...(code ? { code } : {}),
      });
      if (result.disabled) {
        setTotpEnabled(false);
        setTotpSetup(redactTotpEnrollSecrets());
        setTotpSecretVisible(false);
        setTotpDisableCodeInput('');
        setTotpMessage(t('Two-factor authentication has been disabled.'));
      } else {
        setTotpError(t('Unable to disable two-factor authentication.'));
      }
    } catch (error) {
      setTotpError(error instanceof Error ? error.message : t('Unable to disable two-factor authentication.'));
    } finally {
      setTotpBusy(null);
    }
  }, [brokerId, t, totpDisableCodeInput]);

  const accentColor = isDark ? '#347DFF' : '#3B82F6';
  const trackOn = isDark ? 'rgba(52, 125, 255, 0.46)' : 'rgba(59, 130, 246, 0.5)';
  const trackOff = isDark ? 'rgba(255, 255, 255, 0.18)' : T.borderMedium;
  const thumbOff = isDark ? '#FFFFFF' : '#F4F3F4';

  const pushCapabilityLabel = !pushTokenStatus
    ? t('Checking...')
    : pushTokenStatus.available
      ? `${t('Ready')} (${pushTokenStatus.provider.toUpperCase()})`
      : pushTokenStatus.reason === 'native_push_adapter_not_registered'
        ? t('Unavailable on this build')
        : pushTokenStatus.reason === 'permission_denied'
          ? t('Permission denied')
          : t('Unavailable');

  return (
    <Screen style={styles.screen}>
      <View style={styles.header}>
        <FastPressable
          onPress={handleBack}
          activateOnPressIn
          unstable_pressDelay={0}
          latencyLabel="security.back"
          hitSlop={{ top: 16, bottom: 16, left: 16, right: 16 }}
          style={styles.backBtn}
          accessibilityRole="button"
          accessibilityLabel={t('Back')}
        >
          <Ionicons name="arrow-back" size={22} color={T.text} />
        </FastPressable>
        <View style={styles.headerTitleWrap}>
          <Text style={styles.headerTitle} numberOfLines={1}>{t('Security')}</Text>
        </View>
        <View style={styles.headerRightSpacer} />
      </View>

      <ScrollView
        style={styles.flex}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="always"
        canCancelContentTouches={Platform.OS === 'ios'}
        showsVerticalScrollIndicator={false}
      >
        <Text style={styles.sectionLabel}>{t('BIOMETRIC ACCESS')}</Text>
        <View style={styles.card}>
          <View style={styles.row}>
            <View style={styles.iconBox}>
              <Ionicons name="finger-print-outline" size={20} color={accentColor} />
            </View>
            <View style={styles.rowTextWrap}>
              <Text style={styles.rowTitle}>{t('Biometric Lock')}</Text>
              <Text style={styles.rowSub}>{capability.label}</Text>
            </View>
            <Switch
              testID="security-biometric-lock-toggle"
              value={biometricLockEnabled}
              onValueChange={(value) => void handleToggleBiometricLock(value)}
              disabled={toggling}
              trackColor={{ false: trackOff, true: trackOn }}
              thumbColor={biometricLockEnabled ? accentColor : thumbOff}
            />
          </View>
          <View style={styles.divider} />
          <View style={styles.detailRow}>
            <Text style={styles.detailText}>{capability.detail}</Text>
            {statusMessage ? (
              <Text style={styles.warningText}>{statusMessage}</Text>
            ) : null}
          </View>
        </View>

        <Text style={styles.sectionLabel}>{t('TWO-FACTOR AUTHENTICATION (TOTP)')}</Text>
        <View style={styles.card}>
          <View style={styles.row}>
            <View style={styles.iconBox}>
              <Ionicons name="key-outline" size={20} color={accentColor} />
            </View>
            <View style={styles.rowTextWrap}>
              <Text style={styles.rowTitle}>{t('Authenticator App (2FA)')}</Text>
              <Text style={styles.rowSub}>
                {totpEnabled
                  ? t('Enabled · Secret redacted')
                  : totpSetup
                    ? t('Pending verification')
                    : t('Not enabled')}
              </Text>
            </View>
          </View>
          <View style={styles.divider} />
          <View style={styles.detailRow}>
            {totpSetup ? (
              <View style={styles.totpEnrollBox}>
                {totpSetup.otpauth_uri ? (
                  <View style={styles.qrWrap}>
                    <QRCode value={totpSetup.otpauth_uri} size={148} />
                  </View>
                ) : null}
                {totpSetup.secret ? (
                  <View style={styles.secretMetaRow}>
                    <Text style={styles.detailText}>
                      {totpSecretVisible
                        ? `${t('Manual Key')}: ${totpSetup.secret}`
                        : `${t('Manual Key')}: ••••••••${totpSetup.secret.slice(-4)}`}
                    </Text>
                    <FastPressable
                      onPress={() => setTotpSecretVisible((prev) => !prev)}
                      latencyLabel="security.totp.toggleSecret"
                      hitSlop={8}
                    >
                      <Text style={[styles.inlineActionText, { color: accentColor }]}>
                        {totpSecretVisible ? t('Hide') : t('Reveal once')}
                      </Text>
                    </FastPressable>
                  </View>
                ) : null}
                <TextInput
                  value={totpCodeInput}
                  onChangeText={(next) => setTotpCodeInput(sanitizeTotpCode(next))}
                  placeholder={t('Enter 6-digit code')}
                  placeholderTextColor={T.textMuted}
                  keyboardType="number-pad"
                  maxLength={8}
                  style={styles.codeInput}
                />
                <View style={styles.totpBtnRow}>
                  <FastPressable
                    onPress={() => {
                      setTotpSetup(redactTotpEnrollSecrets());
                      setTotpSecretVisible(false);
                      setTotpCodeInput('');
                    }}
                    latencyLabel="security.totp.cancel"
                    style={styles.secondaryBtn}
                  >
                    <Text style={styles.secondaryBtnText}>{t('Cancel')}</Text>
                  </FastPressable>
                  <FastPressable
                    onPress={() => { void handleVerifyTotp(); }}
                    disabled={totpBusy !== null}
                    latencyLabel="security.totp.verify"
                    style={[styles.primaryBtn, { backgroundColor: accentColor }, totpBusy !== null && styles.btnDisabled]}
                  >
                    {totpBusy === 'verify' ? (
                      <ActivityIndicator color="#FFFFFF" size="small" />
                    ) : (
                      <Text style={styles.primaryBtnText}>{t('Verify & Enable')}</Text>
                    )}
                  </FastPressable>
                </View>
              </View>
            ) : totpEnabled ? (
              <View style={styles.totpEnrollBox}>
                <Text style={styles.detailText}>
                  {t('Authenticator 2FA is active. Enter your current 6-digit code to disable it.')}
                </Text>
                <TextInput
                  value={totpDisableCodeInput}
                  onChangeText={(next) => setTotpDisableCodeInput(sanitizeTotpCode(next))}
                  placeholder={t('6-digit code (if required)')}
                  placeholderTextColor={T.textMuted}
                  keyboardType="number-pad"
                  maxLength={8}
                  style={styles.codeInput}
                />
                <FastPressable
                  onPress={() => { void handleDisableTotp(); }}
                  disabled={totpBusy !== null}
                  latencyLabel="security.totp.disable"
                  style={[styles.dangerBtn, totpBusy !== null && styles.btnDisabled]}
                >
                  {totpBusy === 'disable' ? (
                    <ActivityIndicator color="#FFFFFF" size="small" />
                  ) : (
                    <Text style={styles.primaryBtnText}>{t('Disable 2FA')}</Text>
                  )}
                </FastPressable>
              </View>
            ) : (
              <View style={styles.totpEnrollBox}>
                <Text style={styles.detailText}>
                  {t('Protect your trading account with a TOTP authenticator app.')}
                </Text>
                <FastPressable
                  onPress={() => { void handleEnrollTotp(); }}
                  disabled={totpBusy !== null}
                  latencyLabel="security.totp.enroll"
                  style={[styles.primaryBtn, { backgroundColor: accentColor }, totpBusy !== null && styles.btnDisabled]}
                >
                  {totpBusy === 'enroll' ? (
                    <ActivityIndicator color="#FFFFFF" size="small" />
                  ) : (
                    <Text style={styles.primaryBtnText}>{t('Set Up 2FA Authenticator')}</Text>
                  )}
                </FastPressable>
              </View>
            )}
            {totpMessage ? <Text style={styles.successText}>{totpMessage}</Text> : null}
            {totpError ? <Text style={styles.warningText}>{totpError}</Text> : null}
          </View>
        </View>

        <Text style={styles.sectionLabel}>{t('PUSH NOTIFICATIONS')}</Text>
        <View style={styles.card}>
          <View style={styles.row}>
            <View style={styles.iconBox}>
              <Ionicons name="notifications-outline" size={20} color={accentColor} />
            </View>
            <View style={styles.rowTextWrap}>
              <Text style={styles.rowTitle}>{t('Device Registration')}</Text>
              <Text style={styles.rowSub}>{pushCapabilityLabel}</Text>
            </View>
          </View>
          <View style={styles.divider} />
          <View style={styles.detailRow}>
            <Text style={styles.detailText}>
              {deviceId
                ? `${t('Device ID')}: ${deviceId.slice(0, 14)}...`
                : t('Generating device identifier...')}
            </Text>
          </View>
        </View>
      </ScrollView>
    </Screen>
  );
});

function makeSecurityStyles(
  T: ThemeColors,
  isDark: boolean,
  safeTop: number,
  safeBottom: number,
) {
  const cardBg = isDark ? '#1E1E1E' : '#FFFFFF';
  const borderColor = isDark ? 'rgba(255,255,255,0.08)' : 'rgba(15,23,42,0.08)';

  return StyleSheet.create({
    flex: { flex: 1 },
    screen: {
      flex: 1,
      backgroundColor: isDark ? '#121212' : GLight.bg,
    },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: 16,
      paddingTop: Math.max(safeTop, 0) + 8,
      paddingBottom: 12,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: borderColor,
    },
    backBtn: {
      width: 38,
      height: 38,
      borderRadius: 19,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(15,23,42,0.05)',
    },
    headerTitleWrap: {
      flex: 1,
      alignItems: 'center',
      paddingHorizontal: 12,
    },
    headerTitle: {
      color: T.text,
      fontSize: FONT_SIZE.xl,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },
    headerRightSpacer: {
      width: 38,
      height: 38,
    },
    content: {
      padding: 16,
      paddingBottom: Math.max(safeBottom, 16) + 20,
      gap: 10,
    },
    sectionLabel: {
      color: T.textMuted,
      fontSize: FONT_SIZE.xs,
      fontWeight: FONT_WEIGHT.uiSemibold,
      letterSpacing: 0.6,
      marginTop: 8,
      marginLeft: 4,
    },
    card: {
      backgroundColor: cardBg,
      borderRadius: 14,
      borderWidth: 1,
      borderColor,
      overflow: 'hidden',
    },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 14,
      paddingVertical: 14,
      gap: 12,
    },
    iconBox: {
      width: 34,
      height: 34,
      borderRadius: 9,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: isDark ? 'rgba(52, 125, 255, 0.14)' : 'rgba(37, 99, 235, 0.08)',
      borderWidth: 1,
      borderColor: isDark ? 'rgba(91, 155, 255, 0.22)' : 'rgba(37, 99, 235, 0.15)',
    },
    rowTextWrap: {
      flex: 1,
      gap: 2,
    },
    rowTitle: {
      color: T.text,
      fontSize: FONT_SIZE.lg,
      fontWeight: FONT_WEIGHT.medium,
    },
    rowSub: {
      color: T.textMuted,
      fontSize: FONT_SIZE.sm,
    },
    divider: {
      height: StyleSheet.hairlineWidth,
      backgroundColor: borderColor,
    },
    detailRow: {
      paddingHorizontal: 14,
      paddingVertical: 12,
      gap: 6,
    },
    detailText: {
      color: T.textMuted,
      fontSize: FONT_SIZE.sm,
      lineHeight: 19,
    },
    warningText: {
      color: '#EF4444',
      fontSize: FONT_SIZE.sm,
      lineHeight: 19,
    },
    successText: {
      color: '#22C55E',
      fontSize: FONT_SIZE.sm,
      lineHeight: 19,
    },
    totpEnrollBox: {
      gap: 10,
    },
    qrWrap: {
      alignSelf: 'center',
      padding: 12,
      borderRadius: 12,
      backgroundColor: '#FFFFFF',
    },
    secretMetaRow: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 8,
    },
    inlineActionText: {
      fontSize: FONT_SIZE.sm,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },
    codeInput: {
      borderWidth: 1,
      borderColor,
      borderRadius: 10,
      paddingHorizontal: 12,
      paddingVertical: 10,
      color: T.text,
      fontSize: FONT_SIZE.lg,
      fontVariant: ['tabular-nums'],
      letterSpacing: 3,
      textAlign: 'center',
    },
    totpBtnRow: {
      flexDirection: 'row',
      gap: 10,
    },
    primaryBtn: {
      flex: 1,
      borderRadius: 10,
      paddingVertical: 11,
      alignItems: 'center',
      justifyContent: 'center',
    },
    dangerBtn: {
      borderRadius: 10,
      paddingVertical: 11,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: '#EF4444',
    },
    secondaryBtn: {
      borderRadius: 10,
      borderWidth: 1,
      borderColor,
      paddingVertical: 11,
      paddingHorizontal: 16,
      alignItems: 'center',
      justifyContent: 'center',
    },
    secondaryBtnText: {
      color: T.text,
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.medium,
    },
    primaryBtnText: {
      color: '#FFFFFF',
      fontSize: FONT_SIZE.md,
      fontWeight: FONT_WEIGHT.uiSemibold,
    },
    btnDisabled: { opacity: 0.5 },
  });
}
