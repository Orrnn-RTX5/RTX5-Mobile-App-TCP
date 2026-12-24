// =============================================================================
// FILE: src/features/settings/BrokerDetailLaunchShell.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Draws a fast, look-alike first frame (preview) of the Broker Detail screen.
// It shows the chosen broker's logo or initials, the "Open a demo account" and
// "Open a real account" option cards, and a non-editable preview of the login
// form so the screen appears instantly when a user picks a broker.
//
// WHY IT EXISTS:
// The real BrokerDetailScreen loads saved credentials, fetches broker server
// lists, and mounts interactive inputs and sheets. Showing this lightweight
// shell first hides that setup work so navigation feels snappy.
//
// WORDS USED:
// - Launch shell: A visual-only stand-in for a screen shown for a split second
//   until the full interactive screen finishes mounting.
// - Sign-up gate: Boolean flags (showDemoSignUp / showRealSignUp) from the
//   broker's public config telling the UI which registration buttons to hide.
// - memo: React helper that skips re-rendering a component if its props did
//   not change.
// =============================================================================

import Ionicons from '@expo/vector-icons/Ionicons';
import { memo, useMemo } from 'react';
import { Image, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTranslation } from '../../i18n/useTranslation';
import { useIsDarkTheme } from '../../state/themeMode';
import { useUserPreferences } from '../../state/userPreferences';
import { resolveSettingsAccountEnvironment } from './SettingsScreen/accountEnvironmentBadge';
import { FastPressable } from '../../ui/components/FastPressable';
import { useTheme, type ThemeColors } from '../../ui/theme/useTheme';
import type { BrokerDetailLaunchSelection } from './brokerDetailLaunchController';
import { FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/typography';

// Props for the lightweight Broker Detail preview frame shown during route handoff.
type BrokerDetailLaunchShellProps = Readonly<{
  selection: BrokerDetailLaunchSelection;
  onBack: () => void;
  onOpenDemo?: () => void;

  /**
   * Contract v3 sign-up gate (public /broker/config flags), resolved by the
   * caller so this first frame stays data-free. Both default to shown.
   */
  showDemoSignUp?: boolean;
  showRealSignUp?: boolean;
  backLatencyLabel?: string;
}>;

// Extracts up to two uppercase initials from a broker's name (falling back to "BR")
// for the avatar circle when no logo image URL is available.
const formatBrokerInitials = (name: string) => {
  const words = name.replace(/\([^)]*\)/g, '').trim().split(/\s+/).filter(Boolean);
  return words.slice(0, 2).map((word) => word.charAt(0)).join('').toUpperCase() || 'BR';
};

// Combines the broker's ID and display name cleanly without duplicating the ID
// if the broker name already contains it.
const formatBrokerDisplayName = (selection: BrokerDetailLaunchSelection) => {
  const name = selection.brokerName.trim();
  const id = selection.brokerId.trim();
  if (!id) return name;
  if (!name) return id;

  return name.toLowerCase().includes(id.toLowerCase()) ? name : `${id} ${name}`;
};

/**
 * Lightweight, data-free first frame for the selected broker. It deliberately
 * contains no query, secure-storage, editable-field, or overlay-sheet work.
 */
export const BrokerDetailLaunchShell = memo(function BrokerDetailLaunchShell({
  selection,
  onBack,
  onOpenDemo,
  showDemoSignUp = true,
  showRealSignUp = true,
  backLatencyLabel = 'brokerDetail.launch.back',
}: BrokerDetailLaunchShellProps) {
  // Read theme, localization, safe-area padding, and whether a live real account is already active.
  const T = useTheme();
  const { t } = useTranslation();
  const insets = useSafeAreaInsets();
  const isDark = useIsDarkTheme();
  const hasActiveRealAccount = useUserPreferences(
    (state) =>
      state.isLoggedIn &&
      resolveSettingsAccountEnvironment(undefined, {
        accountType: state.accountType,
        source: state.accountEnvironmentSource,
      }) === 'real',
  );

  // Build theme-aware styles matching BrokerDetailScreen so the swap is invisible to the eye.
  const styles = useMemo(
    () => makeStyles(T, isDark, insets.top, insets.bottom),
    [T, insets.bottom, insets.top, isDark],
  );

  const displayName = formatBrokerDisplayName(selection) || t('Broker');
  const server = selection.brokerServer || selection.brokerId || t('Server');

  return (
    <View style={styles.page} testID="broker-detail-launch-shell">
      {/* Top navigation header with immediate Back button and selected broker name */}
      <View style={styles.header}>
        <FastPressable
          style={styles.iconBtn}
          hitSlop={15}
          onPress={onBack}
          activateOnPressIn
          activateOnTouchStart
          latencyLabel={backLatencyLabel}
          latencyBudgetMs={50}
          unstable_pressDelay={0}
          accessibilityRole="button"
          accessibilityLabel={t('Back')}
        >
          <Ionicons name="arrow-back" size={26} color={T.text} />
        </FastPressable>
        <Text style={styles.headerTitle} numberOfLines={1}>{selection.brokerName || t('Broker')}</Text>
      </View>

      {/* Non-scrolling preview matching BrokerDetailScreen: broker card, registration options, login form */}
      <ScrollView
        scrollEnabled={false}
        pointerEvents={onOpenDemo ? 'auto' : 'none'}
        keyboardShouldPersistTaps="always"
        canCancelContentTouches={false}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.scrollContent}
      >
        {/* Selected broker identity card (logo or initials badge + display name) */}
        <View style={styles.brokerSummaryCard}>
          <View style={styles.brokerSummaryTop}>
            <View
              style={[
                styles.brokerLogoMark,
                selection.brokerLogoUrl
                  ? {
                      backgroundColor: 'transparent',
                      borderWidth: 1,
                      borderColor: isDark ? 'rgba(255,255,255,0.16)' : 'rgba(15,23,42,0.14)',
                    }
                  : null,
              ]}
            >
              {selection.brokerLogoUrl ? (
                <Image
                  key={selection.brokerLogoUrl}
                  source={{ uri: selection.brokerLogoUrl }}
                  style={styles.brokerLogoImage}
                  resizeMode="contain"
                  accessibilityIgnoresInvertColors
                />
              ) : (
                <Text style={styles.brokerLogoText}>{formatBrokerInitials(displayName)}</Text>
              )}
            </View>
            <View style={styles.brokerSummaryBody}>
              <View style={styles.brokerKickerRow}>
                <Text style={styles.brokerEyebrow}>{t('Selected broker')}</Text>
              </View>
              <Text style={styles.brokerName} numberOfLines={1}>{displayName}</Text>
            </View>
          </View>
        </View>

            {/* Demo / Real account registration card (only "Open a demo account" is tappable here) */}
            <LaunchOptionsPanel
              demoTitle={t('Open a demo account')}
              demoSubtitle={t('To learn trading and to test your strategies')}
              realTitle={t('Open a real account')}
              realSubtitle={t('For live trading, additional identification is required')}
              hasActiveRealAccount={hasActiveRealAccount}
              onOpenDemo={onOpenDemo}
              showDemo={showDemoSignUp}
              showReal={showRealSignUp}
              styles={styles}
              T={T}
            />

            {/* Static preview of the existing-account login form */}
            <View style={styles.loginPanel}>
              <LaunchLoginHeader
                existingLabel={t('Existing account')}
                secureLabel={t('Secure')}
                title={t('Login to an existing account')}
                styles={styles}
              />
              <LaunchCredentialFields
                loginLabel={t('Login')}
                passwordLabel={t('Password')}
                styles={styles}
                T={T}
              />
              <LaunchField label={t('Server')} value={server} icon="server-outline" trailing="chevron-down" styles={styles} T={T} strong />
              <LaunchLoginFooter
                savePasswordLabel={t('Save password')}
                forgotPasswordLabel={t('Forgot password?')}
                loginLabel={t('Login')}
                styles={styles}
              />
            </View>
      </ScrollView>
    </View>
  );
});

// Renders the "Open a demo account" and "Open a real account" card group.
// Returns null if the broker has disabled both registration options.
const LaunchOptionsPanel = memo(function LaunchOptionsPanel({
  demoTitle,
  demoSubtitle,
  realTitle,
  realSubtitle,
  hasActiveRealAccount,
  onOpenDemo,
  showDemo,
  showReal,
  styles,
  T,
}: {
  demoTitle: string;
  demoSubtitle: string;
  realTitle: string;
  realSubtitle: string;
  hasActiveRealAccount: boolean;
  onOpenDemo?: () => void;
  showDemo: boolean;
  showReal: boolean;
  styles: ReturnType<typeof makeStyles>;
  T: ThemeColors;
}) {
  // Brokers that disable sign-up (registration flags false) show no options.
  if (!showDemo && !showReal) return null;

  return (
    <View style={styles.optionPanel}>
      {showDemo ? (
        <LaunchOption
          icon="school"
          title={demoTitle}
          subtitle={demoSubtitle}
          onPress={onOpenDemo}
          latencyLabel="brokerDetail.launch.openDemo"
          styles={styles}
          T={T}
        />
      ) : null}
      {showDemo && showReal ? <View style={styles.optionDivider} /> : null}
      {showReal ? (
        <LaunchOption
          icon="trending-up"
          title={realTitle}
          subtitle={realSubtitle}
          disabled={hasActiveRealAccount}
          styles={styles}
          T={T}
        />
      ) : null}
    </View>
  );
});

// Renders the "Existing account / Login to an existing account" card title.
const LaunchLoginHeader = memo(function LaunchLoginHeader({
  existingLabel,
  title,
  styles,
}: {
  existingLabel: string;
  secureLabel?: string;
  title: string;
  styles: ReturnType<typeof makeStyles>;
}) {
  return (
    <View style={styles.panelHeader}>
      <View style={styles.panelTitleTopRow}>
        <View style={styles.panelTitleRow}>
          <Text style={styles.panelEyebrow}>{existingLabel}</Text>
        </View>
      </View>
      <Text style={styles.sectionTitle}>{title}</Text>
    </View>
  );
});

// Renders static look-alike Login and Password fields for the initial preview frame.
const LaunchCredentialFields = memo(function LaunchCredentialFields({
  loginLabel,
  passwordLabel,
  styles,
  T,
}: {
  loginLabel: string;
  passwordLabel: string;
  styles: ReturnType<typeof makeStyles>;
  T: ThemeColors;
}) {
  return (
    <>
      <LaunchField label={loginLabel} value={loginLabel} icon="person-outline" styles={styles} T={T} />
      <LaunchField label={passwordLabel} value={passwordLabel} icon="lock-closed-outline" trailing="eye-outline" styles={styles} T={T} />
    </>
  );
});

// Renders the static Save Password checkbox, Forgot Password link, and Login button.
const LaunchLoginFooter = memo(function LaunchLoginFooter({
  savePasswordLabel,
  forgotPasswordLabel,
  loginLabel,
  styles,
}: {
  savePasswordLabel: string;
  forgotPasswordLabel: string;
  loginLabel: string;
  styles: ReturnType<typeof makeStyles>;
}) {
  return (
    <>
      <View style={styles.formMetaRow}>
        <View style={styles.checkboxRow}>
          <Ionicons name="checkbox" size={22} color="#2563EB" />
          <Text style={styles.checkboxText}>{savePasswordLabel}</Text>
        </View>
        <Text style={styles.forgotText}>{forgotPasswordLabel}</Text>
      </View>
      <View style={styles.loginBtn}>
        <Text style={styles.loginBtnText}>{loginLabel}</Text>
      </View>
    </>
  );
});

// One account-creation row inside LaunchOptionsPanel (interactive if onPress is passed).
function LaunchOption({ icon, title, subtitle, disabled = false, onPress, latencyLabel, styles, T }: {
  icon: 'school' | 'trending-up';
  title: string;
  subtitle: string;
  disabled?: boolean;
  onPress?: () => void;
  latencyLabel?: string;
  styles: ReturnType<typeof makeStyles>;
  T: ThemeColors;
}) {
  const content = (
    <>
      <View style={styles.optionIcon}><Ionicons name={icon} size={18} color="#FFFFFF" /></View>
      <View style={styles.optionTextWrap}>
        <Text style={styles.optionTitle}>{title}</Text>
        <Text style={styles.optionSub} numberOfLines={2}>{subtitle}</Text>
      </View>
      {!disabled ? <Ionicons name="chevron-forward" size={18} color={T.textSub} /> : null}
    </>
  );

  if (onPress && !disabled) {
    return (
      <FastPressable
        style={styles.optionCommand}
        onPress={onPress}
        activateOnPressIn
        activateOnTouchStart
        latencyLabel={latencyLabel ?? 'brokerDetail.launch.option'}
        latencyBudgetMs={50}
        unstable_pressDelay={0}
      >
        {content}
      </FastPressable>
    );
  }

  return (
    <View style={[styles.optionCommand, disabled && styles.optionRowDisabled]}>
      {content}
    </View>
  );
}

// Static input-box preview showing a label, leading icon, placeholder/value, and optional trailing icon.
function LaunchField({ label, value, icon, trailing, strong = false, styles, T }: {
  label: string;
  value: string;
  icon: 'person-outline' | 'lock-closed-outline' | 'server-outline';
  trailing?: 'eye-outline' | 'chevron-down';
  strong?: boolean;
  styles: ReturnType<typeof makeStyles>;
  T: ThemeColors;
}) {
  return (
    <View style={styles.fieldBlock}>
      <Text style={styles.inputLabel}>{label}</Text>
      <View style={styles.inputShell}>
        <Ionicons name={icon} size={19} color={T.textMuted} />
        <Text style={[styles.inputPreview, strong && styles.serverValue]} numberOfLines={1}>{value}</Text>
        {trailing ? <Ionicons name={trailing} size={19} color={T.textSub} /> : null}
      </View>
    </View>
  );
}

// Builds theme-aware styles matching BrokerDetailScreen so the handoff is seamless.
function makeStyles(T: ThemeColors, isDark: boolean, safeTop: number, safeBottom: number) {
  const surface = isDark ? T.glass2 : '#FFFFFF';
  const softSurface = isDark ? 'rgba(255,255,255,0.045)' : '#F8FAFC';
  const divider = isDark ? T.borderSubtle : 'rgba(15,23,42,0.08)';
  const border = isDark ? T.border : 'rgba(15,23,42,0.08)';

  return StyleSheet.create({
    page: { flex: 1, backgroundColor: T.bg },
    header: { flexDirection: 'row', alignItems: 'center', paddingLeft: 16, paddingRight: 16, paddingTop: safeTop + 8, paddingBottom: 12, gap: 8, backgroundColor: T.bg },
    iconBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
    headerTitle: { flex: 1, color: T.text, fontSize: FONT_SIZE.heading, fontWeight: FONT_WEIGHT.medium },
    scrollContent: { paddingHorizontal: 20, paddingBottom: Math.max(32, safeBottom + 16), backgroundColor: T.bg },
    brokerSummaryCard: { marginTop: 4, marginBottom: 10, padding: 14, borderRadius: 18, backgroundColor: surface, borderWidth: 1, borderColor: border },
    brokerSummaryTop: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    brokerLogoMark: { width: 48, height: 48, borderRadius: 14, alignItems: 'center', justifyContent: 'center', backgroundColor: '#2563EB' },
    brokerLogoText: { color: '#FFFFFF', fontSize: FONT_SIZE.titleSm, fontWeight: FONT_WEIGHT.uiSemibold },
    brokerLogoImage: { width: 38, height: 38 },
    brokerSummaryBody: { flex: 1, minWidth: 0 },
    brokerKickerRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 4 },
    brokerEyebrow: { color: T.textMuted, fontSize: FONT_SIZE.xs, fontWeight: FONT_WEIGHT.medium, textTransform: 'uppercase', marginBottom: 3 },
    brokerName: { color: T.text, fontSize: FONT_SIZE.titleSm, fontWeight: FONT_WEIGHT.uiSemibold },
    brokerServerPill: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', maxWidth: '100%', gap: 6, marginTop: 8, paddingHorizontal: 9, minHeight: 28, borderRadius: 14, backgroundColor: softSurface, borderWidth: 1, borderColor: divider },
    brokerServerLine: { color: T.textSub, flexShrink: 1, fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.regular },
    readyPill: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 9, minHeight: 26, borderRadius: 13, backgroundColor: isDark ? T.upGlow : T.upGlow },
    readyDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: T.trading.profit },
    readyText: { color: T.trading.profit, fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.regular },
    optionPanel: { marginBottom: 12, borderRadius: 18, backgroundColor: surface, borderWidth: 1, borderColor: border, overflow: 'hidden' },
    optionCommand: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 78, paddingHorizontal: 14, paddingVertical: 12 },
    optionDivider: { height: 1, marginLeft: 64, backgroundColor: divider },
    optionRowDisabled: { opacity: 0.55 },
    optionIcon: { width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: '#2563EB' },
    optionTextWrap: { flex: 1, minWidth: 0 },
    optionTitle: { color: T.text, fontSize: FONT_SIZE.base, fontWeight: FONT_WEIGHT.medium, lineHeight: 18 },
    optionSub: { color: T.textSub, fontSize: FONT_SIZE.sm, lineHeight: 16, marginTop: 3 },
    loginPanel: { padding: 16, borderRadius: 18, backgroundColor: surface, borderWidth: 1, borderColor: border },
    panelHeader: { gap: 8, marginBottom: 16 },
    panelTitleTopRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
    panelTitleRow: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 10 },
    panelIconMark: { width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: isDark ? 'rgba(37,99,235,0.16)' : 'rgba(37,99,235,0.10)' },
    panelEyebrow: { color: T.textMuted, fontSize: FONT_SIZE.xs, fontWeight: FONT_WEIGHT.medium, textTransform: 'uppercase' },
    securePill: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 9, minHeight: 28, borderRadius: 14, backgroundColor: isDark ? T.upGlow : T.upGlow },
    secureText: { color: T.trading.profit, fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.regular },
    sectionTitle: { color: T.text, fontSize: FONT_SIZE.titleSm, fontWeight: FONT_WEIGHT.uiSemibold, lineHeight: 22 },
    fieldBlock: { gap: 7, marginBottom: 12 },
    inputLabel: { color: T.textSub, fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.medium, textTransform: 'uppercase' },
    inputShell: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 50, paddingHorizontal: 13, borderRadius: 14, backgroundColor: softSurface, borderWidth: 1, borderColor: divider },
    inputPreview: { flex: 1, color: T.textMuted, fontSize: FONT_SIZE.xl },
    serverValue: { color: T.text, fontSize: FONT_SIZE.lg, fontWeight: FONT_WEIGHT.uiSemibold },
    formMetaRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginTop: 2, marginBottom: 14 },
    checkboxRow: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 36, flexShrink: 1 },
    checkboxText: { color: T.text, fontSize: FONT_SIZE.md, fontWeight: FONT_WEIGHT.regular },
    forgotText: { color: '#2563EB', fontSize: FONT_SIZE.md, fontWeight: FONT_WEIGHT.uiSemibold },
    loginBtn: { alignItems: 'center', justifyContent: 'center', backgroundColor: '#2563EB', minHeight: 54, borderRadius: 16 },
    loginBtnText: { color: '#FFFFFF', fontSize: FONT_SIZE.xl, fontWeight: FONT_WEIGHT.semibold },
  });
}
