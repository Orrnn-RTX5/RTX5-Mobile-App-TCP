// =============================================================================
// FILE: src/features/auth/DemoAccountScreen.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Renders the Demo Account registration form where a user creates a free
// practice trading account with virtual money. It collects the user's name,
// email, phone number (with a searchable country dialing code picker), master
// password, password confirmation, and investor password, shows the broker's
// demo account rules (currency, leverage, starting balance), lets them pick an
// origin broker, and checks that they agreed to legal terms before submitting.
//
// HOW IT WORKS:
// - This component focuses on display, local form validation, password strength
//   indicators, and keeping the active input scrolled above the phone keyboard.
// - Actual network submission and session creation live in `GuestFlowHost.tsx`.
// - When `preview={true}` is passed (used by `DemoAccountLaunchCover`), it
//   renders an identical visual frame without keyboard listeners, autofill, or
//   picker sheets so it stays lightweight in the background.
//
// WORDS USED:
// - Demo account: A practice trading account funded with virtual money so users
//   can learn trading without risking real cash.
// - Master password vs. Investor password: The master password allows placing
//   and closing trades; the investor password gives read-only viewing access.
// - Leverage (e.g., 1:100): A multiplier brokers provide so a smaller balance
//   can control a larger trade size.
// - ActionSheet: A slide-up bottom sheet used here to search/select a broker or
//   phone country code.
// =============================================================================

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, AppState, Keyboard, KeyboardAvoidingView, Linking, Platform, ScrollView, Text, TextInput, View, useWindowDimensions } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import Svg, { Path } from 'react-native-svg';
import { LinearGradient } from 'expo-linear-gradient';
import { initialWindowMetrics, useSafeAreaInsets } from 'react-native-safe-area-context';
import { FastPressable as Pressable } from '../../ui/components/FastPressable';
import { useTheme } from '../../ui/theme/useTheme';
import { useThemeMode } from '../../state/themeMode';
import { useTranslation } from '../../i18n/useTranslation';
import { makeDemoAccountStyles } from './demoAccountStyles';
import { resolveStableChoiceSheetInsets } from './tradeChoiceSheetAnimation';
import { validateDemoForm } from '../../api/guestAuthentication';
import { ActionSheet } from '../../ui/components/ActionSheet';
import type { DemoBrokerOption } from './demoBrokerOptions';
import { DEFAULT_PHONE_COUNTRY, PHONE_COUNTRIES, phoneCountrySearchDetails } from './phoneCountries';
import { useAutofillHighlightReset } from './autofillHighlightReset';
import { useAppForeground } from '../../hooks/useAppForeground';

const DEMO_AUTOFILL_FIELDS = ['email', 'password', 'confirmation', 'investorPassword'] as const;
type DemoAutofillField = (typeof DEMO_AUTOFILL_FIELDS)[number];
const FALLBACK_CARET_BLINK_MS = 530;
// Keep native TextInputs, below-the-fold form fields, and dormant picker sheets strictly
// off the ~220ms open-slide animation on phones so tapping "Open a demo account" / "New Account"
// glides at a locked 60/120fps with zero Frame-0 ReactEditText / UITextField stall.
const DEMO_FORM_INTERACTIVE_INPUTS_DEFER_MS = 260;
const DEMO_FORM_BELOW_FOLD_DEFER_MS = 320;
const REGISTER_GRADIENT_COLORS = ['#1597FF', '#006DFF'] as const;
const GRADIENT_START = { x: 0, y: 0 } as const;
const GRADIENT_END = { x: 1, y: 1 } as const;
const STRENGTH_LEVELS = [0, 1, 2, 3] as const;
const EMPTY_BROKER_ACTIONS: Array<{ label: string; selected?: boolean; disabled?: boolean; subtitle?: string; onPress?: () => void }> = [];
const EMPTY_COUNTRY_ACTIONS: Array<{
  key: string;
  label: string;
  subtitle: string;
  countrySearch: { names: string[]; isoCode: string; callingCodes: readonly string[] };
  selected: boolean;
  disabled: boolean;
  onPress: () => void;
}> = [];

// Isolated 530 ms blink leaf so Android empty-shield caret blinking never
// re-renders the entire DemoAccountScreen form and pauses in background.
function DemoFallbackCaret({ style }: { style: any }) {
  const appForeground = useAppForeground();
  const [visible, setVisible] = useState(true);
  useEffect(() => {
    if (!appForeground) {
      setVisible(true);
      return;
    }
    setVisible(true);
    const interval = setInterval(() => {
      setVisible(prev => !prev);
    }, FALLBACK_CARET_BLINK_MS);
    return () => clearInterval(interval);
  }, [appForeground]);
  return visible ? <View pointerEvents="none" style={style} /> : null;
}

// Canonical RTX5 legal document URLs opened externally when the active broker
// config does not supply custom HTTPS legal links.
export const DEFAULT_DEMO_TERMS_URL = 'https://rtx5.orrnn.com/terms-conditions';
export const DEFAULT_DEMO_PRIVACY_POLICY_URL = 'https://rtx5.orrnn.com/privacy-policy';

// Identifiers for each text input on the form, used to track scroll positions
// so the active field stays visible when the on-screen keyboard opens.
type Field = 'firstName' | 'lastName' | 'email' | 'phone' | 'investorPassword' | 'password' | 'confirmation';

// All form values, broker metadata, and callbacks passed in by GuestFlowHost
// (or dummy values when rendered inside DemoAccountLaunchCover).
type Props = {
  name: string; email: string; phone: string; investorPassword: string; password: string; confirmation: string;
  onNameChange: (value: string) => void; onEmailChange: (value: string) => void; onPhoneChange: (value: string) => void;
  onPasswordChange: (value: string) => void; onConfirmationChange: (value: string) => void;
  onInvestorPasswordChange: (value: string) => void;
  brokerName: string; leverage?: number; initialBalance?: number | string; currency?: string; explanation?: string; error?: string; retryMessage?: React.ReactNode;
  brokerId: string; brokerOptions: readonly DemoBrokerOption[]; onSelectBroker: (brokerId: string) => void;
  busy: boolean; hydrating: boolean; disabled: boolean;
  termsUrl?: unknown; privacyUrl?: unknown; recoveryUrl?: unknown;
  onSubmit: () => void; onBack: () => void; onLogin: () => void; onChangeBroker: () => void;

  /**
   * Display-only copy for the instant launch cover: the same first frame as
   * the real form, but it takes no input, keeps no keyboard listeners, mounts
   * no picker sheets and is invisible to autofill.
   */
  preview?: boolean;
};

/** Previous Demo Account presentation, driven by the shared authentication coordinator. */
function DemoAccountScreenInner(props: Props) {
  const T = useTheme();
  const isDark = useThemeMode() === 'dark';
  const insets = useSafeAreaInsets();
  const stableInsets = resolveStableChoiceSheetInsets(insets, initialWindowMetrics?.insets);
  const { width, height, fontScale } = useWindowDimensions();
  const { t } = useTranslation();
  const [keyboardVisible, setKeyboardVisible] = useState(false);

  // On phone screens (height < 1040), Header + First/Last Name + Email + Phone + Master password
  // fill 100% of the Frame-0 viewport. During the 220ms entrance slide we render pixel-identical
  // lightweight visual input boxes (< 4ms mount; tapping any field immediately promotes & focuses
  // its real TextInput), then activate native TextInputs at 260ms and mount below-the-fold fields
  // at 320ms — eliminating both Frame-0 and mid-slide mount jank on Android and iOS.
  const isCompactNativeViewport =
    Platform.OS !== 'web'
    && !props.preview
    && typeof height === 'number'
    && height > 0
    && height < 1040;
  const [inputsInteractive, setInputsInteractive] = useState(!isCompactNativeViewport);
  const [belowFoldReady, setBelowFoldReady] = useState(!isCompactNativeViewport);
  const fieldInputRefs = useRef<Partial<Record<Field, TextInput | null>>>({});
  const pendingFocusFieldRef = useRef<Field | null>(null);

  const promoteInputsAndFocus = (fieldKey: Field) => {
    if (props.busy || props.preview) return;
    pendingFocusFieldRef.current = fieldKey;
    if (!inputsInteractive) {
      setInputsInteractive(true);
    } else {
      fieldInputRefs.current[fieldKey]?.focus();
    }
  };

  useEffect(() => {
    if (inputsInteractive && belowFoldReady) return undefined;
    const interactiveTimer = !inputsInteractive
      ? setTimeout(() => {
          setInputsInteractive(true);
        }, DEMO_FORM_INTERACTIVE_INPUTS_DEFER_MS)
      : null;
    const belowFoldTimer = !belowFoldReady
      ? setTimeout(() => {
          setBelowFoldReady(true);
        }, DEMO_FORM_BELOW_FOLD_DEFER_MS)
      : null;
    return () => {
      if (interactiveTimer !== null) clearTimeout(interactiveTimer);
      if (belowFoldTimer !== null) clearTimeout(belowFoldTimer);
    };
  }, [belowFoldReady, inputsInteractive]);

  useEffect(() => {
    if (!inputsInteractive) return undefined;
    const targetField = pendingFocusFieldRef.current;
    if (!targetField) return undefined;
    pendingFocusFieldRef.current = null;
    const focusTimerId = setTimeout(() => {
      if (AppState.currentState === 'active') {
        fieldInputRefs.current[targetField]?.focus();
      }
    }, 0);
    return () => clearTimeout(focusTimerId);
  }, [inputsInteractive]);

  // Build responsive styles (hitting LRU cache on repeat/prewarmed opens) using
  // primitive inset deps so re-renders never miss useMemo.
  const styles = useMemo(
    () => makeDemoAccountStyles(
      T,
      isDark,
      { top: stableInsets.top, bottom: stableInsets.bottom, left: stableInsets.left, right: stableInsets.right },
      width,
      fontScale,
    ),
    [T, fontScale, isDark, stableInsets.bottom, stableInsets.left, stableInsets.right, stableInsets.top, width],
  );
  const keyboardScrollStyle = useMemo(
    () => ({ paddingBottom: (Platform.OS === 'android' ? 220 : 120) + stableInsets.bottom }),
    [stableInsets.bottom],
  );

  // Local visibility toggles and immediate refs mirroring password inputs so
  // rapid autofill followed by a Register tap validates the newest characters.
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmation, setShowConfirmation] = useState(false);
  const [showInvestorPassword, setShowInvestorPassword] = useState(false);
  const investorPasswordValue = useRef(props.investorPassword);
  const passwordValue = useRef(props.password);
  const confirmationValue = useRef(props.confirmation);
  passwordValue.current = props.password;
  investorPasswordValue.current = props.investorPassword;
  confirmationValue.current = props.confirmation;

  // Split full name into first/last boxes and track local checkbox, error, and picker sheet state.
  const [firstName, setFirstName] = useState(() => props.name.split(/\s+/)[0] ?? '');
  const [lastName, setLastName] = useState(() => props.name.split(/\s+/).slice(1).join(' '));
  const firstNameValue = useRef(firstName);
  const lastNameValue = useRef(lastName);
  firstNameValue.current = firstName;
  lastNameValue.current = lastName;
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [formError, setFormError] = useState('');
  const [brokerPickerOpen, setBrokerPickerOpen] = useState(false);
  const [countryPickerOpen, setCountryPickerOpen] = useState(false);
  const [phoneCountry, setPhoneCountry] = useState(DEFAULT_PHONE_COUNTRY);

  // Format dial code + local mobile digits into a single phone string sent to the API.
  const formatSubmittedPhone = (dialCode: string, numberText: string) => {
    const trimmed = numberText.trim();
    if (!trimmed) return '';
    return trimmed.startsWith('+') ? trimmed : `${dialCode}${trimmed}`;
  };

  const [phoneNumber, setPhoneNumber] = useState(() => props.phone || '');
  const phoneValue = useRef(props.phone || '');
  if (!phoneNumber && props.phone) {
    phoneValue.current = props.phone;
  }
  const scroll = useRef<ScrollView | null>(null);
  const fieldPositions = useRef<Partial<Record<Field, number>>>({});
  const focusedField = useRef<Field | null>(null);
  const focusTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const credentialInputRefs = useRef<Partial<Record<DemoAutofillField, TextInput | null>>>({});
  const autofillReset = useAutofillHighlightReset<DemoAutofillField>({
    fields: DEMO_AUTOFILL_FIELDS,
    values: {
      email: props.email,
      password: props.password,
      confirmation: props.confirmation,
      investorPassword: props.investorPassword,
    },
    disabled: props.busy || props.preview || !inputsInteractive || Platform.OS === 'web',
    enableEmptyShield: Platform.OS === 'android' && !props.preview && inputsInteractive,
    blurField: fieldKey => { credentialInputRefs.current[fieldKey]?.blur(); },
  });

  // Scrolls the form so the currently focused input stays comfortably above the keyboard.
  const revealFocusedField = () => {
    const position = focusedField.current ? fieldPositions.current[focusedField.current] : undefined;
    if (position === undefined) return;
    scroll.current?.scrollTo({ y: Math.max(0, position - (Platform.OS === 'android' ? 232 : 176)), animated: true });
  };

  // Cancel any pending scroll timer when the screen unmounts.
  useEffect(() => () => { if (focusTimer.current) clearTimeout(focusTimer.current); }, []);

  // Track keyboard open/close so bottom scroll padding expands while typing.
  useEffect(() => {
    // The hidden preview must not re-render whenever a keyboard opens elsewhere.
    if (props.preview) return undefined;
    const show = Keyboard.addListener('keyboardDidShow', () => setKeyboardVisible(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboardVisible(false));

    return () => { show.remove(); hide.remove(); };
  }, [props.preview]);

  // Once the keyboard finishes opening, nudge the scroll view on the next paint frame.
  useEffect(() => {
    if (!keyboardVisible) return;
    const frame = requestAnimationFrame(revealFocusedField);
    return () => cancelAnimationFrame(frame);
  }, [keyboardVisible]);

  // Validate all registration inputs locally before asking GuestFlowHost to call the server.
  const requestRegistration = () => {
    if (props.busy || props.disabled || !termsAccepted) return;
    const error = validateDemoForm({
      name: `${firstNameValue.current} ${lastNameValue.current}`.trim() || props.name,
      firstName: firstNameValue.current,
      lastName: lastNameValue.current,
      email: props.email,
      phone: phoneValue.current,
      investorPassword: investorPasswordValue.current,
      password: passwordValue.current,
      confirmation: confirmationValue.current,
    });
    if (error) { setFormError(error); return; }
    setFormError('');
    props.onSubmit();
  };

  // Remember which input gained focus and scroll it into view right away plus
  // once more after the keyboard slide animation settles.
  const focusField = (field: Field) => {
    if (focusTimer.current) clearTimeout(focusTimer.current);
    focusedField.current = field;
    revealFocusedField(); focusTimer.current = setTimeout(revealFocusedField, Platform.OS === 'android' ? 260 : 80);
  };

  // Only accept secure HTTPS links for external legal and recovery documents.
  // Fall back to the canonical RTX5 legal URLs when the broker config omits them.
  const legalUrl = (value: unknown) => {
    if (typeof value !== 'string') return '';
    const trimmed = value.trim();
    return /^https:\/\//.test(trimmed) ? trimmed : '';
  };
  const termsUrl = legalUrl(props.termsUrl) || DEFAULT_DEMO_TERMS_URL;
  const privacyUrl = legalUrl(props.privacyUrl) || DEFAULT_DEMO_PRIVACY_POLICY_URL;
  const recoveryUrl = legalUrl(props.recoveryUrl);
  const disabled = props.busy || props.disabled || !termsAccepted;

  // Latch picker activation so Frame 0 never runs the 250-country map or broker
  // option map until the user actually opens each bottom sheet; once opened,
  // rows stay populated between opens so re-opening is instant.
  const hasOpenedBrokerPickerRef = useRef(false);
  if (brokerPickerOpen) hasOpenedBrokerPickerRef.current = true;
  const brokerPickerPopulated = brokerPickerOpen || hasOpenedBrokerPickerRef.current;

  // Build selectable broker rows for the "Origin broker" bottom sheet on first open.
  const brokerActions = useMemo(() => {
    if (props.preview || !brokerPickerPopulated) return EMPTY_BROKER_ACTIONS;
    return props.brokerOptions.length ? props.brokerOptions.map(broker => ({
      label: broker.name,
      selected: broker.brokerId === props.brokerId,
      disabled: props.busy || !broker.server,
      subtitle: broker.server ? undefined : t('Connection settings unavailable'),
      onPress: () => { setBrokerPickerOpen(false); props.onSelectBroker(broker.brokerId); },
    })) : [{ label: t('Broker list unavailable'), disabled: true }];
  }, [brokerPickerPopulated, props.brokerOptions, props.brokerId, props.busy, props.onSelectBroker, props.preview, t]);

  // Keep latest phone number in a ref so typing a phone digit does not rebuild all
  // 250 `countryActions` items (500× `t()` calls + 250 closures) on every keystroke.
  const phoneNumberRef = useRef(phoneNumber);
  phoneNumberRef.current = phoneNumber;

  const hasOpenedCountryPickerRef = useRef(false);
  if (countryPickerOpen) hasOpenedCountryPickerRef.current = true;
  const countryPickerPopulated = countryPickerOpen || hasOpenedCountryPickerRef.current;

  // Defer building all 250 country rows until the user taps the phone code picker
  // so opening "Open a demo account" paints Frame 0 with zero 250-item loop lag;
  // once opened, keep rows populated between opens for instant reuse.
  const countryActions = useMemo(() => {
    if (props.preview || !countryPickerPopulated) return EMPTY_COUNTRY_ACTIONS;
    return PHONE_COUNTRIES.map(country => {
      const localizedName = t(country.name);
      return {
        key: country.code,
        label: `${country.flag} ${localizedName}`,
        subtitle: phoneCountrySearchDetails(country),
        countrySearch: { names: [country.name, localizedName], isoCode: country.code, callingCodes: country.dialCodes },
        selected: country.code === phoneCountry.code,
        disabled: props.busy || !country.dialCodes.length,
        onPress: () => {
          setPhoneCountry(country);
          const nextPhone = formatSubmittedPhone(country.dialCodes[0] ?? '', phoneNumberRef.current);
          phoneValue.current = nextPhone;
          props.onPhoneChange(nextPhone);
        },
      };
    });
  }, [countryPickerPopulated, phoneCountry.code, props.busy, props.onPhoneChange, props.preview, t]);

  const iconColor = isDark ? T.textSub : T.textMuted;
  const accentColor = isDark ? T.accent : T.trading.buy.primary;

  // Renders one labeled form input row, optionally adding a show/hide password
  // eye button and a 4-bar strength meter (length, letters, digits, symbols).
  const field = (key: Field, label: string, placeholder: string, value: string, change: (value: string) => void, icon: React.ComponentProps<typeof Ionicons>['name'], secure = false) => {
    const visible = key === 'investorPassword'
      ? showInvestorPassword
      : key === 'confirmation'
        ? showConfirmation
        : showPassword;

    const toggleVisibility = key === 'investorPassword'
      ? setShowInvestorPassword
      : key === 'confirmation'
        ? setShowConfirmation
        : setShowPassword;

    const visibilityLabel = key === 'investorPassword'
      ? visible ? 'Hide investor password' : 'Show investor password'
      : key === 'confirmation'
        ? visible ? 'Hide confirm master password' : 'Show confirm master password'
        : visible ? 'Hide master password' : 'Show master password';

    // Score password strength on 4 checks ONLY for password fields (not name/email/confirmation).
    const isPasswordStrengthField = key === 'password' || key === 'investorPassword';
    let strength = 0;
    let passwordValid = false;
    let strengthColor = '#64748B';
    if (isPasswordStrengthField && value) {
      const hasLength = value.length >= 8;
      const hasLetter = /[A-Za-z]/.test(value);
      const hasDigit = /[0-9]/.test(value);
      const hasSymbol = /[^A-Za-z0-9]/.test(value);
      strength = (hasLength ? 1 : 0) + (hasLetter ? 1 : 0) + (hasDigit ? 1 : 0) + (hasSymbol ? 1 : 0);
      passwordValid = hasLength && hasLetter && hasDigit;
      strengthColor = passwordValid ? '#22C55E' : strength >= 2 ? '#F59E0B' : '#EF4444';
    }

    const isCredentialField =
      key === 'email' || key === 'password' || key === 'confirmation' || key === 'investorPassword';

    return (
      <View style={styles.inputRow} onLayout={event => {
        fieldPositions.current[key] = event.nativeEvent.layout.y;
        if (keyboardVisible && focusedField.current === key) revealFocusedField();
      }}>
        <Text style={styles.inputLabel}>{t(label)}{key === 'investorPassword' ? <Text style={styles.inputOptionalLabel}> ({t('optional')})</Text> : null}</Text>
        <View style={styles.inputShell}>
          <Ionicons name={icon} size={21} color={iconColor} style={styles.inputRowIcon} />
          <View style={styles.inputFlexWrap}>
            {!inputsInteractive && !props.preview ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={t(label)}
                disabled={props.busy}
                unstable_pressDelay={0}
                onPress={() => promoteInputsAndFocus(key)}
                style={{ flex: 1, minHeight: 44, justifyContent: 'center' }}
              >
                <Text
                  numberOfLines={1}
                  style={{
                    color: value ? T.text : T.textMuted,
                    fontSize: styles.input.fontSize,
                    fontWeight: styles.input.fontWeight,
                    includeFontPadding: false,
                  }}
                >
                  {value ? (secure && !visible ? '••••••••' : value) : t(placeholder)}
                </Text>
              </Pressable>
            ) : (
              <>
                {isCredentialField && autofillReset.isFieldShielded(key) ? (
                  <Text pointerEvents="none" numberOfLines={1} style={styles.shieldPlaceholder}>
                    {t(placeholder)}
                  </Text>
                ) : null}
                {isCredentialField && autofillReset.showFieldFallbackCaret(key) ? (
                  <DemoFallbackCaret style={styles.fallbackCaret} />
                ) : null}
                <TextInput
                  key={isCredentialField ? autofillReset.getFieldKey(key) : undefined}
                  ref={node => {
                    fieldInputRefs.current[key] = node;
                    if (isCredentialField) credentialInputRefs.current[key] = node;
                  }}
                  accessibilityLabel={t(label)} style={isCredentialField ? [styles.input, autofillReset.getFieldShieldStyle(key)] : styles.input} value={value} placeholder={t(placeholder)}
                  placeholderTextColor={T.textMuted} onChangeText={value => {
                    // Match the host's immediate fields: autofill followed by Register
                    // must validate the latest text before React commits a new render.
                    if (key === 'password') passwordValue.current = value;
                    if (key === 'investorPassword') investorPasswordValue.current = value;
                    if (key === 'confirmation') confirmationValue.current = value;
                    if (formError) setFormError('');
                    change(value);
                    if (isCredentialField) autofillReset.handleFieldChange(key, value);
                  }} editable={!props.busy && !props.preview} importantForAutofill={props.preview ? 'no' : undefined}
                  onFocus={() => {
                    if (isCredentialField) autofillReset.handleFieldFocus(key);
                    focusField(key);
                  }} autoCapitalize={key === 'firstName' || key === 'lastName' ? 'words' : 'none'}
                  onBlur={() => {
                    if (focusedField.current === key) focusedField.current = null;
                    if (isCredentialField) autofillReset.handleFieldBlur(key);
                  }}
                  autoCorrect={false} spellCheck={false} disableFullscreenUI secureTextEntry={secure && !visible}
                  keyboardType={key === 'email' ? 'email-address' : 'default'}
                  textContentType={secure ? 'newPassword' : key === 'email' ? 'emailAddress' : 'name'}
                  autoComplete={secure ? 'new-password' : key === 'email' ? 'email' : 'name'}
                  selectionColor={accentColor} cursorColor={accentColor} underlineColorAndroid="transparent"
                />
              </>
            )}
          </View>
          {secure ? <Pressable accessibilityRole="button" accessibilityLabel={t(visibilityLabel)} accessibilityState={{ disabled: props.busy }} disabled={props.busy} onPress={() => toggleVisibility(value => !value)} hitSlop={15} style={styles.eyeIconBtn}>
            <Ionicons name={visible ? 'eye-off-outline' : 'eye-outline'} size={21} color={iconColor} />
          </Pressable> : null}
        </View>
        {isPasswordStrengthField ? <>
          <View style={styles.passwordStrengthRow}>{STRENGTH_LEVELS.map(level => <View key={level} style={[styles.passwordStrengthBar, level < strength && { backgroundColor: strengthColor }]} />)}</View>
          <Text style={styles.passwordStrengthText}>{t('Password strength:')} <Text style={{ color: strengthColor }}>{value ? t(passwordValid ? 'Strong' : strength >= 2 ? 'Medium' : 'Weak') : ''}</Text></Text>
        </> : null}
      </View>
    );
  };

  // Renders an inline tappable legal link (Terms, Privacy Policy, or Account Recovery).
  const legalLink = (label: string, url: string) => (
    <Text
      accessibilityRole={url ? 'link' : undefined}
      style={styles.linkText}
      onPress={url ? () => {
        void Promise.resolve(Linking.openURL(url)).catch(() => {
          Alert?.alert?.(t(label), url);
        });
      } : undefined}
    >
      {t(label)}
    </Text>
  );

  // Renders a read-only box showing broker-assigned demo rules (Currency, Leverage, Initial balance).
  const policyField = (label: string, icon: React.ComponentProps<typeof Ionicons>['name'], value = '--', paired = false) => <View style={paired ? styles.halfColumn : styles.inputRow}>
    <Text style={styles.inputLabel}>{t(label)}</Text>
    <View style={styles.inputShell} accessible accessibilityLabel={`${t(label)}: ${value === '--' ? t('Assigned by your broker') : value}`}>
      <Ionicons name={icon} size={21} color={iconColor} style={styles.inputRowIcon} />
      <Text style={styles.selectValue} numberOfLines={1}>{value}</Text>
    </View>
  </View>;

  // Render the full Demo Account registration page: top header, keyboard-avoiding
  // scrollable form (identity, phone + country code, master/investor passwords,
  // read-only broker policy fields, origin broker picker, terms checkbox, and
  // Register CTA), plus the two searchable bottom picker sheets (skipped in preview mode).
  return <View style={styles.bg} pointerEvents={props.preview ? 'none' : undefined}>
    <View style={styles.headerRow}>
      <Pressable accessibilityRole="button" accessibilityLabel={t('Back')} onPress={props.onBack} hitSlop={10} activateOnTouchStart latencyLabel="register.back" latencyBudgetMs={50} style={styles.headerBackButton}>
        <Svg width={24} height={24} viewBox="0 0 24 24" pointerEvents="none">
          <Path d="M19 12H5M12 5l-7 7 7 7" fill="none" stroke={T.text}
            strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />
        </Svg>
      </Pressable>
      <Text accessibilityRole="header" style={styles.headerTitle} numberOfLines={1}>Demo Account</Text>
      <View style={styles.headerRightSpacer} />
    </View>
    <KeyboardAvoidingView style={styles.container} behavior="padding">
      <ScrollView ref={scroll} style={styles.scrollViewport} contentContainerStyle={keyboardVisible ? [styles.scrollContent, keyboardScrollStyle] : styles.scrollContent} keyboardShouldPersistTaps="always" canCancelContentTouches={Platform.OS === 'ios'} showsVerticalScrollIndicator keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}>
        <View style={styles.formContainer}>
          {props.explanation ? <Text style={[styles.passwordStrengthText, styles.explanationText]}>{props.explanation}</Text> : null}
          {field('firstName', 'First name', 'Enter first name', firstName, value => { if (formError) setFormError(''); firstNameValue.current = value; setFirstName(value); props.onNameChange(`${value} ${lastNameValue.current}`.trim()); }, 'person-outline')}
          {field('lastName', 'Last name', 'Enter last name', lastName, value => { if (formError) setFormError(''); lastNameValue.current = value; setLastName(value); props.onNameChange(`${firstNameValue.current} ${value}`.trim()); }, 'person-outline')}
          {field('email', 'Email', 'Enter email address', props.email, props.onEmailChange, 'mail-outline')}
          <View style={styles.inputRow} onLayout={event => {
            fieldPositions.current.phone = event.nativeEvent.layout.y;
            if (keyboardVisible && focusedField.current === 'phone') revealFocusedField();
          }}>
            <Text style={styles.inputLabel}>{t('Phone')}</Text>
            <View style={styles.inputShell}>
              <Ionicons name="call-outline" size={21} color={iconColor} style={styles.inputRowIcon} />
              <Pressable style={styles.phoneCodeButton} accessibilityRole="button" accessibilityLabel={`${t('Select country code')}: ${t(phoneCountry.name)}, ${phoneCountry.dialCodes[0]}`} accessibilityState={{ expanded: countryPickerOpen, disabled: props.busy }} disabled={props.busy} onPress={() => { Keyboard.dismiss(); setCountryPickerOpen(true); }}>
                <Text style={styles.phoneCodeText} numberOfLines={1}>{phoneCountry.flag} {phoneCountry.dialCodes[0]}</Text>
                <Ionicons name="chevron-down" size={14} color={iconColor} />
              </Pressable>
              <View style={styles.phoneCodeDivider} />
              {!inputsInteractive && !props.preview ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={t('Mobile number')}
                  disabled={props.busy}
                  unstable_pressDelay={0}
                  onPress={() => promoteInputsAndFocus('phone')}
                  style={{ flex: 1, minHeight: 44, justifyContent: 'center' }}
                >
                  <Text
                    numberOfLines={1}
                    style={{
                      color: phoneNumber ? T.text : T.textMuted,
                      fontSize: styles.input.fontSize,
                      fontWeight: styles.input.fontWeight,
                      includeFontPadding: false,
                    }}
                  >
                    {phoneNumber || t('Enter phone number')}
                  </Text>
                </Pressable>
              ) : (
                <TextInput ref={node => { fieldInputRefs.current.phone = node; }} style={styles.input} accessibilityLabel={t('Mobile number')} placeholder={t('Enter phone number')} placeholderTextColor={T.textMuted} value={phoneNumber} onChangeText={value => {
                  if (formError) setFormError('');
                  setPhoneNumber(value);
                  const nextPhone = formatSubmittedPhone(phoneCountry.dialCodes[0] ?? '', value);
                  phoneValue.current = nextPhone;
                  props.onPhoneChange(nextPhone);
                }} editable={!props.busy && !props.preview} importantForAutofill={props.preview ? 'no' : undefined}
                  keyboardType="phone-pad" textContentType="telephoneNumber" autoComplete="tel-national" autoCorrect={false} spellCheck={false} autoCapitalize="none" disableFullscreenUI
                  onFocus={() => focusField('phone')} onBlur={() => { if (focusedField.current === 'phone') focusedField.current = null; }}
                  selectionColor={accentColor} cursorColor={accentColor} underlineColorAndroid="transparent" />
              )}
            </View>
          </View>
          {field('password', 'Master password', 'Enter master password', props.password, props.onPasswordChange, 'lock-closed-outline', true)}
          {belowFoldReady ? <>
            {field('confirmation', 'Confirm master password', 'Confirm master password', props.confirmation, props.onConfirmationChange, 'lock-closed-outline', true)}
            {field('investorPassword', 'Investor password', 'Enter investor password', props.investorPassword, props.onInvestorPasswordChange, 'lock-closed-outline', true)}
            <View style={styles.twoColumnRow}>
              {policyField('Currency', 'cash-outline', props.currency || '--', true)}
              {policyField('Leverage', 'speedometer-outline', props.leverage === undefined ? '--' : `1:${props.leverage}`, true)}
            </View>
            {props.initialBalance !== undefined ? policyField('Initial balance', 'wallet-outline', String(props.initialBalance)) : null}
            <View style={styles.inputRow}>
              <Text style={styles.inputLabel}>{t('Origin broker')}</Text>
              <Pressable style={styles.inputShell} accessibilityRole="button" accessibilityLabel={t('Select broker')} accessibilityState={{ expanded: brokerPickerOpen, disabled: props.busy }} disabled={props.busy} unstable_pressDelay={0} onPress={() => { Keyboard.dismiss(); setBrokerPickerOpen(true); }}>
                <Ionicons name="business-outline" size={21} color={iconColor} style={styles.inputRowIcon} />
                <Text style={styles.selectValue} numberOfLines={1}>{props.brokerName || t('Select broker')}</Text>
                <Ionicons name="chevron-down" size={20} color={iconColor} />
              </Pressable>
            </View>
            <View style={styles.termsRow}>
              <Pressable accessibilityRole="checkbox" accessibilityLabel={t('I agree to the terms and privacy policy')} accessibilityState={{ checked: termsAccepted, disabled: props.busy }} disabled={props.busy} onPress={() => setTermsAccepted(value => !value)} hitSlop={11}>
                <View style={[styles.checkbox, termsAccepted && styles.checkboxChecked]}>{termsAccepted ? <Ionicons name="checkmark" size={17} color="#fff" /> : null}</View>
              </Pressable>
              <Text style={styles.termsText}>{t('I agree to the')}{' '}{legalLink('Terms and Conditions', termsUrl)} {t('and')} {legalLink('Privacy Policy', privacyUrl)}.</Text>
            </View>
            {props.error || formError ? <View style={[styles.inlineStatus, styles.inlineStatusError]}><Text accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.inlineStatusText}>{props.error || formError}</Text></View> : null}
            {props.retryMessage ? <Text accessibilityLiveRegion="polite" style={[styles.passwordStrengthText, styles.retryText]}>{props.retryMessage}</Text> : null}
            <Pressable accessibilityRole="button" accessibilityLabel={t('Register demo account')} accessibilityState={{ disabled, busy: props.busy }} disabled={disabled} onPress={requestRegistration} style={({ pressed }) => [styles.registerBtn, disabled && styles.registerBtnDisabled, pressed && !disabled && styles.registerBtnPressed]}>
              <LinearGradient colors={REGISTER_GRADIENT_COLORS} start={GRADIENT_START} end={GRADIENT_END} style={styles.registerGradient}>
                {props.busy ? <ActivityIndicator accessibilityLabel={t(props.hydrating ? 'Loading account and trading policy' : 'Submitting authentication')} color="#fff" /> : null}
                <Text style={styles.registerBtnText}>{t(props.busy ? props.hydrating ? 'Loading account…' : 'Submitting…' : 'Register a demo account')}</Text>
              </LinearGradient>
            </Pressable>
            {!props.busy && props.error ? <View style={styles.loginPromptContainer}>
              <Pressable accessibilityRole="button" accessibilityLabel={t('Login to an existing account')} onPress={props.onLogin} hitSlop={10}>
                <Text style={styles.loginLinkText}>{t('Login to an existing account')}</Text>
              </Pressable>
            </View> : null}
            {recoveryUrl ? <View style={styles.loginPromptContainer}>{legalLink('Account recovery', recoveryUrl)}</View> : null}
          </> : null}
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
    {brokerPickerPopulated ? (
      <>
        {props.preview ? null : <ActionSheet visible={brokerPickerOpen} onClose={() => setBrokerPickerOpen(false)} title={t('Select broker')} presentation="mt5Plain" searchable searchPlaceholder={t('Search brokers...')} detent="large" deferOffscreenActions maximumVisibleActionRows={12} keepFullHeightOnKeyboard instantOpen entryMotion="mt5Slide" mt5SlideMotionProfile="fast" immediateHostHideOnClose runActionAfterClose={false}
          actions={brokerActions} />}
      </>
    ) : null}
    {countryPickerPopulated ? (
      <>
        {props.preview ? null : <ActionSheet visible={countryPickerOpen} onClose={() => setCountryPickerOpen(false)} title={t('Select country code')} searchable searchPlaceholder={t('Search country or code')}
          instantOpen entryMotion="instant" immediateHostHideOnClose runActionAfterClose={false} detent="large" deferOffscreenActions actions={countryActions} />}
      </>
    ) : null}
  </View>;
}

export const DemoAccountScreen =
  typeof React.memo === 'function'
    ? React.memo(DemoAccountScreenInner)
    : DemoAccountScreenInner;
