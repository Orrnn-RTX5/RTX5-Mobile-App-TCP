// =============================================================================
// FILE: src/features/auth/LoginAccountScreen.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Renders the visual UI for signing into a trading account. Depending on the
// props passed in by `GuestFlowHost`, it displays one of three layouts:
// 1. `choicePopup={true}`: A bottom sheet ("Trading Account Required") shown
//    when a guest taps Buy/Sell, letting them pick Create Demo Account, Login,
//    or Keep without login.
// 2. `variant="broker"`: The broker-focused login screen shown after selecting
//    a broker from the Brokers list (broker card, "Open a demo account" button,
//    Login/Password/Server fields, Save password checkbox, Forgot password).
// 3. `variant="login"`: The classic "Login Account" screen with a broker server
//    row, Login ID & Password inputs, Remember me checkbox, and register link.
//
// HOW IT WORKS:
// - Purely presentational: holds only local UI state (show/hide password toggle,
//   broken-logo fallback, and keyboard scroll offsets). All form values and
//   network requests are managed by `GuestFlowHost.tsx`.
// - Strips raw IP:port suffixes from server names before displaying them so
//   users see clean broker/server names.
// =============================================================================

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Image, KeyboardAvoidingView, Linking, Platform, ScrollView, StyleSheet, Text, TextInput, View, useWindowDimensions } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FastPressable as Pressable } from '../../ui/components/FastPressable';
import { Screen } from '../../ui/components/Screen';
import { useTheme } from '../../ui/theme/useTheme';
import { useIsDarkTheme } from '../../state/themeMode';
import { useTranslation } from '../../i18n/useTranslation';
import { makeLoginAccountStyles } from './loginAccountStyles';
import { makeBrokerAccountStyles } from './brokerAccountStyles';
import { useAutofillHighlightReset } from './autofillHighlightReset';
import { FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/typography';

// Inputs, visual mode flags, and action callbacks supplied by GuestFlowHost
// (or by LoginAccountLaunchCover when rendered in display-only preview mode).
type Props = {
  variant: 'login' | 'broker'; choicePopup?: boolean; onChooseLogin?: () => void;
  brokerId: string; brokerName: string; serverName: string; logoUrl?: string;
  identity: string; password: string; remember: boolean;
  onIdentityChange: (value: string) => void; onPasswordChange: (value: string) => void; onRememberChange: (value: boolean) => void;
  explanation?: string; error?: string; retryMessage?: string; recoveryUrl?: unknown;
  busy: boolean; hydrating: boolean; disabled: boolean; demoAllowed: boolean;
  onSubmit: () => void; onDemo: () => void; onBack: () => void; onChangeBroker: () => void;

  /**
   * Display-only copy for the pre-built launch cover: the fields take no
   * input or autofill and the page does not follow the keyboard.
   */
  preview?: boolean;
};

/** Previous login and broker-account layouts; transport belongs to GuestFlowHost. */
export function LoginAccountScreen(props: Props) {
  const T = useTheme(); const isDark = useIsDarkTheme(); const insets = useSafeAreaInsets();
  const { width, height, fontScale } = useWindowDimensions(); const { t } = useTranslation();

  // Build themed stylesheets for both the standard Login screen and the Broker login layout.
  const loginStyles = useMemo(() => makeLoginAccountStyles(T, isDark, insets, width, fontScale), [T, isDark, insets, width, fontScale]);
  const brokerStyles = useMemo(() => makeBrokerAccountStyles(T, isDark, insets.top), [T, isDark, insets.top]);

  // Local UI state for password masking, broken-logo fallback, and scroll position tracking.
  const [showPassword, setShowPassword] = useState(false); const [logoFailed, setLogoFailed] = useState(false);
  const scroll = useRef<ScrollView>(null); const identityInput = useRef<TextInput>(null); const passwordInput = useRef<TextInput>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const positions = useRef<Record<string, number>>({});
  const autofillReset = useAutofillHighlightReset<'identity' | 'password'>({
    fields: ['identity', 'password'],
    values: { identity: props.identity, password: props.password },
    disabled: props.busy || props.preview || Platform.OS === 'web',
    enableEmptyShield: Platform.OS === 'android' && !props.preview,
    blurField: field => { (field === 'password' ? passwordInput : identityInput).current?.blur(); },
  });

  // Clear any pending scroll delay timer when unmounting, and retry logo image if broker URL changes.
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  useEffect(() => { setLogoFailed(false); }, [props.logoUrl]);

  // Scrolls the focused credential input cleanly above the phone keyboard.
  const focus = (key: string) => {
    if (timer.current) clearTimeout(timer.current);
    const reveal = () => {
      const offset = props.variant === 'broker' ? (positions.current.panel ?? 0) + (positions.current.group ?? 0) : positions.current.form ?? 0;
      scroll.current?.scrollTo({ y: Math.max(0, offset + (positions.current[key] ?? 0) - 176), animated: true });
    };

    reveal(); timer.current = setTimeout(reveal, Platform.OS === 'android' ? 260 : 80);
  };

  // Compute 2-letter monogram fallback initials and strip raw IP:port addresses from server labels.
  const initials = props.brokerName.split(/\s+/).map(part => part[0]).join('').slice(0, 2).toUpperCase();
  const hasLogo = Boolean(props.logoUrl && !logoFailed);
  const visibleServerName = useMemo(() => {
    const cleaned = String(props.serverName || '')
      .replace(/\s*\((?:\d{1,3}\.){3}\d{1,3}(?::\d+)?\)\s*/g, '')
      .replace(/\s*\([^)]*:\d+\)\s*/g, '')
      .trim();

    if (!cleaned || /^(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?$/.test(cleaned) || /^[a-z0-9.-]+\.[a-z]{2,}:\d+$/i.test(cleaned)) {
      return props.brokerName || props.brokerId;
    }

    return cleaned;
  }, [props.brokerId, props.brokerName, props.serverName]);

  // Open the broker's HTTPS password recovery webpage, or show a helpful fallback alert.
  const recovery = () => {
    if (typeof props.recoveryUrl === 'string' && /^https:\/\//.test(props.recoveryUrl)) void Linking.openURL(props.recoveryUrl);
    else Alert.alert(t('Forgot password?'), t('Contact your broker for account recovery.'));
  };

  // Shared inline feedback banners (pending order draft explanation, errors, rate-limit countdown).
  const feedback = <>
    {props.explanation ? <Text style={{ color: T.textSub, fontSize: FONT_SIZE.base, lineHeight: 20, marginBottom: 16 }}>{props.explanation}</Text> : null}
    {props.error ? <Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={{ color: T.trading.sell.primary, marginBottom: 12 }}>{props.error}</Text> : null}
    {props.retryMessage ? <Text accessibilityLiveRegion="polite" style={{ color: T.textSub, marginBottom: 12 }}>{props.retryMessage}</Text> : null}
  </>;

  // Reusable pieces shared between the broker-branded and standard login screens:
  // loading spinner, password eye button, remember-password checkbox, and credential input box.
  const submitContent = props.busy ? <ActivityIndicator accessibilityLabel={t(props.hydrating ? 'Loading account and trading policy' : 'Submitting authentication')} color="#fff" /> : null;
  const eye = (style: any) => <Pressable accessibilityRole="button" accessibilityLabel={t(showPassword ? 'Hide password' : 'Show password')} style={style} onPress={() => setShowPassword(value => !value)} hitSlop={15}><Ionicons name={showPassword ? 'eye-off-outline' : 'eye-outline'} size={21} color={T.textSub} /></Pressable>;
  const remember = (styles: typeof loginStyles | typeof brokerStyles, label: string) => <Pressable style={styles.checkboxRow} accessibilityRole="checkbox" accessibilityLabel={t(label)} accessibilityState={{ checked: props.remember, disabled: props.busy }} disabled={props.busy} onPress={() => props.onRememberChange(!props.remember)} hitSlop={10}>
    <Ionicons name={props.remember ? 'checkbox' : 'square-outline'} size={24} color={props.remember ? T.trading.buy.primary : T.textSub} /><Text style={styles.checkboxText}>{t(label)}</Text>
  </Pressable>;

  const input = (key: 'identity' | 'password', style: any) => {
    const fieldValue = key === 'identity' ? props.identity : props.password;
    const shieldStyle = autofillReset.getFieldShieldStyle(key);
    const showFallbackCaret = autofillReset.showFieldFallbackCaret(key);

    return <View style={{ flex: 1, minWidth: 0, justifyContent: 'center' }}>
      {showFallbackCaret ? <View pointerEvents="none" style={{ position: 'absolute', left: 1, width: 2, height: 22, borderRadius: 1, backgroundColor: T.accent }} /> : null}
      <TextInput key={autofillReset.getFieldKey(key)} ref={key === 'password' ? passwordInput : identityInput} style={shieldStyle ? [style, shieldStyle] : style} value={fieldValue} onChangeText={next => {
        if (key === 'identity') props.onIdentityChange(next); else props.onPasswordChange(next);
        autofillReset.handleFieldChange(key, next);
      }}
        accessibilityLabel={t(key === 'identity' ? 'Account login or username' : 'Password')} editable={!props.busy && !props.preview} importantForAutofill="no" autoCapitalize="none" autoCorrect={false} spellCheck={false} disableFullscreenUI
        secureTextEntry={key === 'password' && !showPassword} textContentType="none" autoComplete="off"
        onFocus={() => { autofillReset.handleFieldFocus(key); focus(key); }} onBlur={() => autofillReset.handleFieldBlur(key)} returnKeyType={key === 'identity' ? 'next' : 'done'} onSubmitEditing={key === 'identity' ? () => passwordInput.current?.focus() : props.onSubmit} selectionColor={T.accent} cursorColor={T.accent} underlineColorAndroid="transparent" />
    </View>;
  };

  const webAutofillBg = props.variant === 'broker' ? (isDark ? T.glass2 : '#F8FAFC') : (isDark ? T.glass1 : '#FFFFFF');
  const webAutofillStyle = Platform.OS === 'web' ? (
    // @ts-ignore - Web only CSS override to remove browser autofill yellow/blue inset shadow
    <style>{`
      input:-webkit-autofill,
      input:-webkit-autofill:hover,
      input:-webkit-autofill:focus,
      input:-webkit-autofill:active {
        -webkit-box-shadow: 0 0 0 1000px ${webAutofillBg} inset !important;
        -webkit-text-fill-color: ${T.text} !important;
        transition: background-color 5000s ease-in-out 0s;
      }
    `}</style>
  ) : null;

  // Layout 1: "Trading Account Required" bottom choice sheet shown when a guest
  // taps Buy/Sell, offering Create Demo Account, Login, or Keep without login.
  if (props.choicePopup) {
    const draftSummary = props.explanation?.split('. ')[0]?.trim() || '';
    const isSellDraft = /^SELL\b/i.test(draftSummary);
    const sideAccent = isSellDraft ? T.trading.sell.primary : T.trading.buy.primary;
    const sheetSurface = isDark ? T.glass2 : '#FFFFFF';
    const rowTileBg = isDark ? 'rgba(255,255,255,0.04)' : '#F8FAFC';
    const rowPressedBg = isDark ? 'rgba(255,255,255,0.08)' : '#EEF2F6';

    return <View style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: isDark ? 'rgba(0,0,0,0.34)' : 'rgba(0,0,0,0.16)' }}>
      <Pressable style={StyleSheet.absoluteFillObject} onPress={props.onBack} accessibilityRole="button" accessibilityLabel={t('Keep without login')} />
      <View style={{ width: '100%', maxHeight: Math.max(220, height - insets.top - 16), backgroundColor: sheetSurface, borderTopLeftRadius: 18, borderTopRightRadius: 18, borderTopWidth: 1, borderColor: T.border, paddingTop: 10, paddingBottom: Math.max(insets.bottom + 10, 18), paddingLeft: insets.left, paddingRight: insets.right, shadowColor: '#000', shadowOffset: { width: 0, height: -8 }, shadowOpacity: isDark ? 0.36 : 0.12, shadowRadius: 20, elevation: 18 }}>
        <View style={{ alignSelf: 'center', width: 38, height: 4, borderRadius: 2, backgroundColor: T.border, marginBottom: 14 }} />
        <ScrollView bounces={false} showsVerticalScrollIndicator={false} keyboardShouldPersistTaps="always" canCancelContentTouches={Platform.OS === 'ios'}>
          <View style={{ paddingHorizontal: 18, paddingBottom: 14, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: T.border }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
              <Text style={{ color: T.text, fontSize: FONT_SIZE.titleSm, fontWeight: FONT_WEIGHT.semibold, flex: 1 }} numberOfLines={2}>{t('Trading Account Required')}</Text>
              {draftSummary ? <View style={{ paddingHorizontal: 10, paddingVertical: 4, borderRadius: 6, backgroundColor: isSellDraft ? (isDark ? 'rgba(239,68,68,0.16)' : 'rgba(220,38,38,0.10)') : (isDark ? 'rgba(59,130,246,0.16)' : 'rgba(37,99,235,0.10)'), borderWidth: 1, borderColor: isSellDraft ? 'rgba(239,68,68,0.32)' : 'rgba(59,130,246,0.32)' }}>
                <Text style={{ color: sideAccent, fontSize: FONT_SIZE.sm, fontWeight: FONT_WEIGHT.uiSemibold }}>{draftSummary}</Text>
              </View> : null}
            </View>
            <Text style={{ color: T.textSub, fontSize: FONT_SIZE.md, lineHeight: 18, marginTop: 6 }}>{t('Select how you want to continue with')} {visibleServerName}.</Text>
          </View>
          <View style={{ paddingHorizontal: 14, paddingTop: 12, gap: 8 }}>
            <Pressable activateOnPressIn={Platform.OS !== 'ios'} accessibilityRole="button" disabled={props.busy} onPress={props.onDemo} style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', minHeight: 58, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 12, backgroundColor: pressed ? rowPressedBg : rowTileBg, borderWidth: 1, borderColor: T.border }]}>
              <View style={{ width: 38, height: 38, borderRadius: 10, backgroundColor: isDark ? 'rgba(59,130,246,0.16)' : 'rgba(37,99,235,0.10)', alignItems: 'center', justifyContent: 'center', marginRight: 12 }}><Ionicons name="school-outline" size={20} color={T.trading.buy.primary} /></View>
              <View style={{ flex: 1 }}><Text style={{ color: T.text, fontSize: FONT_SIZE.lg, fontWeight: FONT_WEIGHT.uiSemibold }}>{t('Create Demo Account')}</Text><Text style={{ color: T.textSub, fontSize: FONT_SIZE.sm, marginTop: 2 }} numberOfLines={1}>{t('Instant virtual funds for risk-free trading')}</Text></View>
              <Ionicons name="chevron-forward" size={18} color={T.textSub} />
            </Pressable>
            <Pressable activateOnPressIn={Platform.OS !== 'ios'} accessibilityRole="button" disabled={props.busy} onPress={() => (props.onChooseLogin ?? props.onSubmit)()} style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', minHeight: 58, paddingHorizontal: 14, paddingVertical: 10, borderRadius: 12, backgroundColor: pressed ? rowPressedBg : rowTileBg, borderWidth: 1, borderColor: T.border }]}>
              <View style={{ width: 38, height: 38, borderRadius: 10, backgroundColor: isDark ? 'rgba(255,255,255,0.07)' : '#E2E8F0', alignItems: 'center', justifyContent: 'center', marginRight: 12 }}><Ionicons name="log-in-outline" size={20} color={T.text} /></View>
              <View style={{ flex: 1 }}><Text style={{ color: T.text, fontSize: FONT_SIZE.lg, fontWeight: FONT_WEIGHT.uiSemibold }}>{t('Login')}</Text><Text style={{ color: T.textSub, fontSize: FONT_SIZE.sm, marginTop: 2 }} numberOfLines={1}>{t('Sign in to an existing trading account')}</Text></View>
              <Ionicons name="chevron-forward" size={18} color={T.textSub} />
            </Pressable>
            <Pressable activateOnPressIn={Platform.OS !== 'ios'} accessibilityRole="button" disabled={props.busy} onPress={props.onBack} style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', minHeight: 48, paddingHorizontal: 14, borderRadius: 12, marginTop: 2, backgroundColor: pressed ? rowPressedBg : 'transparent', borderWidth: 1, borderColor: T.border }]}>
              <Text style={{ color: T.textSub, fontSize: FONT_SIZE.base, fontWeight: FONT_WEIGHT.medium }}>{t('Keep without login')}</Text>
            </Pressable>
          </View>
        </ScrollView>
      </View>
    </View>;
  }

  // Layout 2: Broker-branded login screen shown after selecting a broker from
  // the Brokers list (includes broker card, Open Demo Account action, and form card).
  if (props.variant === 'broker') {
    const styles = brokerStyles;

    return <Screen><View style={styles.page}>
      {webAutofillStyle}
      <View style={styles.header}><Pressable activateOnPressIn activateOnTouchStart accessibilityRole="button" accessibilityLabel={t('Back')} style={styles.iconBtn} onPress={props.onBack} hitSlop={15}><Ionicons name="arrow-back" size={26} color={T.text} /></Pressable><Text accessibilityRole="header" style={styles.headerTitle} numberOfLines={1}>{props.brokerName}</Text></View>
      <KeyboardAvoidingView style={styles.container} enabled={Platform.OS !== 'ios' && !props.preview} behavior={Platform.OS === 'ios' ? undefined : 'height'}>
        <ScrollView ref={scroll} style={styles.scrollViewport} contentContainerStyle={styles.scrollContent} automaticallyAdjustKeyboardInsets={Platform.OS === 'ios'} keyboardShouldPersistTaps="always" canCancelContentTouches={Platform.OS === 'ios'} keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}>
          <View style={styles.brokerSummaryCard}><View style={styles.brokerSummaryTop}>
            <View style={[styles.brokerLogoMark, hasLogo && { backgroundColor: 'transparent', borderWidth: 1, borderColor: isDark ? 'rgba(255,255,255,0.16)' : 'rgba(15,23,42,0.14)' }]}>{hasLogo ? <Image key={props.logoUrl} source={{ uri: props.logoUrl }} style={styles.brokerLogoImage} resizeMode="contain" onError={() => setLogoFailed(true)} /> : <Text style={styles.brokerLogoText}>{initials}</Text>}</View>
            <View style={styles.brokerSummaryBody}><View style={styles.brokerKickerRow}><Text style={styles.brokerEyebrow}>{t('Selected broker')}</Text></View>
              <Text style={styles.brokerName} numberOfLines={1}>{props.brokerName}</Text>
            </View>
          </View></View>
          {feedback}
          {props.demoAllowed ? <View style={styles.optionPanel}><Pressable style={({ pressed }) => [styles.optionCommand, pressed && styles.optionCommandPressed]} accessibilityRole="button" disabled={props.busy} onPress={props.onDemo}>
            <View style={[styles.optionIcon, styles.optionIconDemo]}><Ionicons name="school" size={18} color="#fff" /></View><View style={styles.optionTextWrap}><Text style={styles.optionTitle}>{t('Open a demo account')}</Text><Text style={styles.optionSub}>{t('To learn trading and to test your strategies')}</Text></View><Ionicons name="chevron-forward" size={18} color={T.textSub} />
          </Pressable></View> : <Text style={styles.optionSub}>{t('Demo signup is disabled. Login and guest browsing are available.')}</Text>}
          <View style={styles.loginPanel} onLayout={event => { positions.current.panel = event.nativeEvent.layout.y; }}>
            <View style={styles.panelHeader}><View style={styles.panelTitleTopRow}><View style={styles.panelTitleRow}><Text style={styles.panelEyebrow}>{t('Existing account')}</Text></View></View><Text style={styles.sectionTitle}>{t('Login to an existing account')}</Text></View>
            <View style={styles.fieldGroup} onLayout={event => { positions.current.group = event.nativeEvent.layout.y; }}>
              {(['identity', 'password'] as const).map(key => <View key={key} style={styles.fieldBlock} onLayout={event => { positions.current[key] = event.nativeEvent.layout.y; }}><Text style={styles.inputLabel}>{t(key === 'identity' ? 'Login' : 'Password')}</Text><View style={styles.inputShell}><Ionicons name={key === 'identity' ? 'person-outline' : 'lock-closed-outline'} size={19} color={T.textMuted} />{input(key, styles.input)}{key === 'password' ? eye(styles.fieldIconButton) : null}</View></View>)}
              <View style={styles.fieldBlock}><Text style={styles.inputLabel}>{t('Server')}</Text><Pressable style={styles.inputShell} accessibilityRole="button" accessibilityLabel={t('Select broker')} onPress={props.onChangeBroker}><Ionicons name="server-outline" size={19} color={T.textMuted} /><Text style={styles.serverValue} numberOfLines={1}>{visibleServerName}</Text><Ionicons name="chevron-down" size={18} color={T.textSub} /></Pressable></View>
            </View>
            <View style={styles.formMetaRow}>{remember(styles, 'Save password')}<Pressable style={styles.forgotBtn} onPress={recovery} accessibilityRole="button"><Text style={styles.forgotText}>{t('Forgot password?')}</Text></Pressable></View>
            <Pressable activateOnPressIn latencyLabel="auth.login.submit" {...(Platform.OS === 'ios' ? { activateOnPressIn: false } : undefined)} latencyBudgetMs={100} accessibilityRole="button" accessibilityState={{ disabled: props.disabled, busy: props.busy }} disabled={props.disabled} style={({ pressed }) => [styles.loginBtn, (pressed || props.disabled) && styles.loginBtnPressed]} onPress={props.onSubmit}>{submitContent || <Text style={styles.loginBtnText}>{t('Login')}</Text>}</Pressable>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </View></Screen>;
  }

  // Layout 3: Classic "Login Account" screen with a broker server picker row,
  // Login ID & Password inputs, Remember me toggle, and register-demo link.
  const styles = loginStyles;

  return <KeyboardAvoidingView style={styles.bg} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
    {webAutofillStyle}
    <View style={styles.headerRow}><Pressable activateOnPressIn activateOnTouchStart accessibilityRole="button" accessibilityLabel={t('Back')} style={styles.backBtn} onPress={props.onBack}><Ionicons name="arrow-back" size={24} color={T.text} /></Pressable><Text accessibilityRole="header" style={styles.headerTitle}>{t('Login Account')}</Text></View>
    <ScrollView ref={scroll} style={styles.container} contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="always" canCancelContentTouches={Platform.OS === 'ios'}>
      <View style={styles.sectionTitleContainer}><Text style={styles.sectionTitle} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={.72}>{t('Sign in to your trading account')}</Text><Text style={styles.sectionSubtitle}>{t('Secure access to your broker workspace')}</Text></View>
      <View style={styles.formContainer} onLayout={event => { positions.current.form = event.nativeEvent.layout.y; }}>
        {feedback}
        <View style={styles.fieldBlock}><Text style={styles.inputLabel}>{t('Broker Server')}</Text><View style={[styles.inputRow, styles.brokerInputRow]}>
          <View style={[styles.brokerAvatar, hasLogo ? { backgroundColor: 'transparent', borderWidth: 1, borderColor: isDark ? 'rgba(255,255,255,0.16)' : 'rgba(15,23,42,0.14)' } : styles.brokerAvatarFallback]}>{hasLogo ? <Image key={props.logoUrl} source={{ uri: props.logoUrl }} style={styles.brokerAvatarImage} resizeMode="contain" onError={() => setLogoFailed(true)} /> : <Text style={styles.brokerAvatarInitials}>{initials}</Text>}</View>
          <View style={styles.fieldValueColumn}><Text style={[styles.input, styles.brokerInput]}>{props.brokerId}</Text><Text style={styles.brokerInlineHint} numberOfLines={1}>{visibleServerName}</Text><View style={styles.brokerHealthStatusSlot} /></View>
          <Pressable style={styles.brokerPickerBtn} accessibilityRole="button" accessibilityLabel={t('Select broker')} onPress={props.onChangeBroker}><Ionicons name="chevron-down" size={19} color={T.accent} /></Pressable>
        </View></View><View style={styles.fieldDivider} />
        {(['identity', 'password'] as const).map(key => <React.Fragment key={key}><View style={styles.fieldBlock} onLayout={event => { positions.current[key] = event.nativeEvent.layout.y; }}><Text style={styles.inputLabel}>{t(key === 'identity' ? 'Login ID' : 'Password')}</Text><View style={styles.inputRow}><Ionicons name={key === 'identity' ? 'person-outline' : 'lock-closed-outline'} size={21} color={T.textSub} style={styles.inputLeadingIcon} />{input(key, [styles.input, styles.stackedInput])}{key === 'password' ? eye(styles.eyeIconBtn) : null}</View></View><View style={styles.fieldDivider} /></React.Fragment>)}
        {remember(styles, 'Remember me')}
        <Pressable activateOnPressIn latencyLabel="auth.login.submit" {...(Platform.OS === 'ios' ? { activateOnPressIn: false } : undefined)} latencyBudgetMs={100} accessibilityRole="button" accessibilityState={{ disabled: props.disabled, busy: props.busy }} disabled={props.disabled} style={({ pressed }) => [styles.loginBtn, (pressed || props.disabled) && styles.loginBtnPressed]} onPress={props.onSubmit}>{submitContent || <Text style={styles.loginBtnText}>{t('LOGIN')}</Text>}</Pressable>
        {props.demoAllowed ? <View style={styles.registerPromptRow}><Text style={styles.registerPromptText}>{t("Don't have an account?")}</Text><Pressable style={styles.registerAccountBtn} disabled={props.busy} onPress={props.onDemo}><Text style={styles.registerAccountText}>{t('Register an account')}</Text></Pressable></View> : <Text style={styles.registerPromptText}>{t('Demo signup is disabled. Login and guest browsing are available.')}</Text>}
      </View>
    </ScrollView>
  </KeyboardAvoidingView>;
}
