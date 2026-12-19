// =============================================================================
// FILE: src/features/trade/OneClickTermsScreen.tsx
//
// What this file does in the UI (in simple words):
// Renders the standalone "One-Click Trading" Terms & Conditions screen where a
// trader can read the execution risk terms and toggle One-Click Trading on or off.
//
// How it works:
// 1. Global Preference Synchronization (`useUserPreferences`):
//    Reads `oneClickAccepted` and updates it through `requestOneClickPreferenceChange`
//    (which prompts for confirmation when disabling One-Click Trading).
// 2. Theme-Adaptive Light & Dark Design (`useTheme`, `useIsDarkTheme`):
//    Uses clean, high-contrast card surfaces, amber risk badges, theme-aware
//    `Switch` track/thumb colors, and an institutional primary action button.
// =============================================================================

import { FastPressable as Pressable } from '../../ui/components/FastPressable';
import Ionicons from '@expo/vector-icons/Ionicons';
import { StyleSheet, Switch, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Screen } from '../../ui/components/Screen';
import { useUserPreferences } from '../../state/userPreferences';
import { spacing , FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/index';
import { useTheme } from '../../ui/theme/useTheme';
import { useIsDarkTheme } from '../../state/themeMode';
import { ThemeColors } from '../../ui/theme/glass';
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from '../../i18n/useTranslation';
import { safeRouterBack } from '../../utils/navigation';
import { requestOneClickPreferenceChange } from './oneClickDisableConfirmation';
import {
  createOneClickDisablePromptState,
  OneClickDisableModal,
  type OneClickDisablePromptState,
} from './OneClickDisableModal';

// Displays the One-Click Trading risk terms, agreement toggle, and confirmation popup.
export function OneClickTermsScreen() {
  const router = useRouter();

  // Read and update the persisted One-Click Trading acceptance flag from user preferences.
  const oneClickAccepted = useUserPreferences(
    (s) => s.oneClickAccepted && s.oneClickDisclaimerAccepted,
  );
  const setOneClickAccepted = useUserPreferences((s) => s.setOneClickAccepted);
  const T = useTheme();
  const isDark = useIsDarkTheme();
  const { t } = useTranslation();

  // Recompute themed styles only when theme tokens or dark-mode state change.
  const styles = useMemo(() => makeStyles(T, isDark), [T, isDark]);
  const [oneClickDisablePrompt, setOneClickDisablePrompt] = useState<OneClickDisablePromptState | null>(null);

  // Routes toggle changes through `requestOneClickPreferenceChange` so turning off
  // One-Click Trading shows a confirmation modal before committing.
  const handleOneClickPreferenceChange = useCallback((nextEnabled: boolean) => {
    requestOneClickPreferenceChange({
      nextEnabled,
      translate: t,
      commit: setOneClickAccepted,
      showAlert: (title, message, buttons) => {
        setOneClickDisablePrompt(createOneClickDisablePromptState(title, message, buttons));
      },
    });
  }, [setOneClickAccepted, t]);

  // Amber warning accent tones adapted for dark and light backgrounds.
  const warningAccent = isDark ? '#F59E0B' : '#D97706';
  const warningText = isDark ? '#FCD34D' : '#92400E';

  return (
    <Screen scroll>
      <View style={styles.container}>
        {/* Header Card with Icon, Title, Subtitle, and HIGH RISK badge */}
        <View style={styles.card}>
          <View style={styles.headerRow}>
            <View style={styles.headerLeft}>
              <View style={styles.iconBadge}>
                <Ionicons name="flash" size={18} color={warningAccent} />
              </View>
              <View style={styles.titleWrap}>
                <Text style={styles.title}>{t('One Click Trading')}</Text>
                <Text style={styles.subtitle}>{t('Instant Market Execution')}</Text>
              </View>
            </View>
            <View style={styles.riskPill}>
              <Ionicons name="warning" size={11} color={warningAccent} />
              <Text style={[styles.riskPillText, { color: warningText }]}>{t('HIGH RISK')}</Text>
            </View>
          </View>

          {/* Structured Terms & Conditions Paragraphs */}
          <View style={styles.clausesBox}>
            <Text style={styles.text}>
              {t('You are about to activate One Click Trading mode. By clicking Accept the terms below, you acknowledge and agree to bound order submission behavior.')}
            </Text>
            <Text style={styles.text}>
              {t('There will be no subsequent confirmation prompt for one-click order actions once activated.')}
            </Text>
            <Text style={[styles.text, styles.lastText]}>
              {t('You agree to accept all risks associated with one-click trading mode, including errors or omissions in submitting orders.')}
            </Text>
          </View>

          {/* Theme-Aware Agreement Toggle Row */}
          <View style={styles.row}>
            <Switch
              value={oneClickAccepted}
              onValueChange={handleOneClickPreferenceChange}
              trackColor={{
                false: isDark ? '#334155' : '#CBD5E1',
                true: isDark ? 'rgba(59, 130, 246, 0.55)' : 'rgba(37, 99, 235, 0.45)',
              }}
              thumbColor={oneClickAccepted ? '#2563EB' : (isDark ? '#E2E8F0' : '#FFFFFF')}
              {...({
                activeThumbColor: '#2563EB',
                activeTrackColor: 'rgba(59, 130, 246, 0.5)',
                thumbTintColor: oneClickAccepted ? '#2563EB' : '#FFFFFF',
              } as any)}
            />
            <Text style={styles.accept}>{t('I Accept these Terms and Conditions')}</Text>
          </View>

          {/* Primary Confirm & Return Button */}
          <Pressable
            disabled={!oneClickAccepted}
            accessibilityState={{ disabled: !oneClickAccepted }}
            style={[styles.button, !oneClickAccepted && styles.buttonDisabled]}
            onPress={() => {
              handleOneClickPreferenceChange(true);
              safeRouterBack(router, '/(tabs)/settings');
            }}
          >
            <Ionicons name="flash" size={16} color="#FFFFFF" />
            <Text style={styles.buttonText}>{t('Accept')}</Text>
          </Pressable>
        </View>
      </View>
      <OneClickDisableModal
        prompt={oneClickDisablePrompt}
        isDark={isDark}
        onClose={() => setOneClickDisablePrompt(null)}
      />
    </Screen>
  );
}

// Builds dark/light themed styles for the terms card, risk badge, and agreement switch row.
const makeStyles = (T: ThemeColors, isDark: boolean) => StyleSheet.create({
  container: {
    padding: spacing.md,
  },

  card: {
    borderRadius: 20,
    borderWidth: 1,
    borderColor: isDark ? 'rgba(255, 255, 255, 0.12)' : T.border,
    backgroundColor: isDark ? '#151922' : '#FFFFFF',
    padding: 18,
  },

  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingBottom: 14,
    marginBottom: 14,
    borderBottomWidth: 1,
    borderBottomColor: isDark ? 'rgba(255, 255, 255, 0.07)' : '#F1F5F9',
  },

  headerLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    flex: 1,
    minWidth: 0,
  },

  iconBadge: {
    width: 38,
    height: 38,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: isDark ? 'rgba(245, 158, 11, 0.32)' : '#FCD34D',
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.14)' : '#FEF3C7',
    alignItems: 'center',
    justifyContent: 'center',
  },

  titleWrap: {
    flex: 1,
    minWidth: 0,
  },

  title: {
    color: isDark ? '#F8FAFC' : '#0F172A',
    fontSize: FONT_SIZE.title,
    fontWeight: FONT_WEIGHT.uiSemibold,
    letterSpacing: -0.2,
  },

  subtitle: {
    color: isDark ? '#94A3B8' : '#64748B',
    fontSize: FONT_SIZE.sm,
    fontWeight: FONT_WEIGHT.regular,
    marginTop: 2,
  },

  riskPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: isDark ? 'rgba(245, 158, 11, 0.32)' : '#FCD34D',
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.14)' : '#FEF3C7',
  },

  riskPillText: {
    fontSize: FONT_SIZE.micro,
    fontWeight: FONT_WEIGHT.medium,
    letterSpacing: 0.5,
  },

  clausesBox: {
    borderRadius: 12,
    borderWidth: 1,
    borderColor: isDark ? 'rgba(245, 158, 11, 0.22)' : '#FDE68A',
    backgroundColor: isDark ? 'rgba(245, 158, 11, 0.07)' : '#FFFBEB',
    padding: 14,
    marginBottom: 14,
  },

  text: {
    color: isDark ? '#CBD5E1' : '#334155',
    fontSize: FONT_SIZE.md,
    lineHeight: 20,
    fontWeight: FONT_WEIGHT.regular,
    marginBottom: 10,
  },

  lastText: {
    marginBottom: 0,
  },

  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: isDark ? 'rgba(255, 255, 255, 0.10)' : '#E2E8F0',
    backgroundColor: isDark ? 'rgba(255, 255, 255, 0.03)' : '#F8FAFC',
    marginBottom: 16,
  },

  accept: {
    color: isDark ? '#F1F5F9' : '#0F172A',
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.medium,
    lineHeight: 19,
    flex: 1,
  },

  button: {
    minHeight: 46,
    paddingVertical: 11,
    paddingHorizontal: 16,
    backgroundColor: '#2563EB',
    borderRadius: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },

  buttonDisabled: {
    opacity: 0.42,
  },

  buttonText: {
    color: '#FFFFFF',
    fontWeight: FONT_WEIGHT.uiSemibold,
    fontSize: FONT_SIZE.lg,
  },
});

