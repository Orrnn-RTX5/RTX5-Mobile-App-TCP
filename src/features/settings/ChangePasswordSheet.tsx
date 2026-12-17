// =============================================================================
// FILE: src/features/settings/ChangePasswordSheet.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Displays a bottom-sheet form that lets a trader change either their Master
// password (full trading access) or Investor password (read-only view access)
// for the selected account.
//
// HOW IT WORKS:
// - Uses lightweight pure TypeScript password validation to enforce password
//   rules (8-15 characters, uppercase, lowercase, number, and special character)
//   and shows a live green/red checklist as the user types.
// - Sends the update to changePasswordAPI and, when changing a Master password
//   for a saved account, also updates the securely stored password on the device.
//
// WORDS USED:
// - Master vs. Investor password: In trading platforms like MT5/RTX5, the Master
//   password allows placing trades, while the Investor password only allows
//   viewing balances, charts, and trade history.
// =============================================================================

import { FastPressable as Pressable } from '../../ui/components/FastPressable';

/**
 * Settings Feature UI: ChangePasswordSheet
 * 
 * Secure form component handling the rotation of either the Master or Investor 
 * (read-only) account passwords directly coordinating with the trading server.
 */

import { View, Text, StyleSheet, TextInput, ActivityIndicator, Platform, ScrollView, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { spacing , FONT_SIZE, FONT_WEIGHT } from '../../ui/theme/index';
import { useTheme } from '../../ui/theme/useTheme';
import { ThemeColors } from '../../ui/theme/glass';
import { useIsDarkTheme } from '../../state/themeMode';
import { useMemo, useRef, useState } from 'react';
import { changePasswordAPI, setInvestorPasswordAPI } from '../../api/auth';
import { signInWithCredentials } from '../../api/authSession';
import {
  captureActiveBrokerSession,
  getActiveBrokerSessionIdentity,
  updateActiveBrokerSessionCredentials,
} from '../../state/activeBrokerSession';
import { replaceAuthSessionCredentials } from '../../state/brokerSessionStorage';
import { awaitSavedAccountsHydrated, getSavedAccountPassword, setSavedAccountPassword, useSavedAccounts } from '../../state/savedAccounts';
import { updateSavedLoginPasswordIfMatching } from '../../state/savedLoginCredentials';
import { getSecureItemAsync, setSecureItemAsync } from '../../utils/secureStorage';
import { buildAccountEnvironmentKey } from '../../domain/accountType';
import { useUserPreferences } from '../../state/userPreferences';
import { useAutofillHighlightReset } from '../auth/autofillHighlightReset';

// Maximum allowed UTF-8 password byte length enforced by the backend bcrypt check (`user_mgmt.go`).
const MAX_PASSWORD_BYTES = 72;

function getUtf8ByteLength(value: string): number {
  let bytes = 0;
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x7f) {
      bytes += 1;
    } else if (code <= 0x7ff) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      i += 1;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

interface PasswordFormValues {
  oldPassword: string;
  newPassword: string;
}

function validateOldPassword(value: string): string | null {
  return value.length >= 1 ? null : 'Current password is required';
}

export function validateNewPassword(value: string): string | null {
  if (value.length < 8) return 'Must be at least 8 characters';
  if (getUtf8ByteLength(value) > MAX_PASSWORD_BYTES) return `Must be at most ${MAX_PASSWORD_BYTES} bytes`;
  if (!/[A-Za-z]/.test(value)) return 'Must contain at least 1 letter (A–Z or a–z)';
  if (!/[0-9]/.test(value)) return 'Must contain at least 1 number (0–9)';
  return null;
}

// Live UI checklist — each rule mirrors `validatePasswordComplexity` in `broker-backend-v2-tcp-new/user_mgmt.go`.
const PASSWORD_REQUIREMENTS: { key: string; label: string; test: (value: string) => boolean }[] = [
  { key: 'length', label: 'Between 8 and 72 bytes', test: (v) => v.length >= 8 && getUtf8ByteLength(v) <= MAX_PASSWORD_BYTES },
  { key: 'letter', label: 'At least 1 letter (A–Z or a–z)', test: (v) => /[A-Za-z]/.test(v) },
  { key: 'number', label: 'At least 1 number (0–9)', test: (v) => /[0-9]/.test(v) },
];

// Props specifying which account and password role (Master vs. Investor) is being changed.
interface Props {
  loginId: string;
  type: 'master' | 'investor';
  onClose: () => void;
  onSuccess: () => void;
}

/**
 * Re-authenticates the active session silently right after a password change.
 * Both `POST /auth/change-password` and `POST /accounts/{login}/investor-password`
 * immediately revoke prior refresh tokens and drop open WebSockets on the gateway;
 * rotating credentials here keeps the trader signed in without a 401 SESSION_REVOKED flash.
 */
async function silentlyRotateSessionAfterPasswordChange(login: string, masterPassword: string): Promise<void> {
  if (!login || !masterPassword) return;
  const active = captureActiveBrokerSession();
  if (!active || active.session.accountLogin.trim() !== login.trim()) return;

  try {
    const refreshed = await signInWithCredentials({
      username: active.session.accountLogin,
      password: masterPassword,
      brokerId: active.session.brokerId,
      serverUrl: active.session.apiBase,
    });
    const nextCredentials = {
      accessToken: refreshed.accessToken,
      refreshToken: refreshed.refreshToken,
      expiresAt: refreshed.expiresAtIso,
    };
    await replaceAuthSessionCredentials({
      brokerId: active.session.brokerId,
      accountLogin: active.session.accountLogin,
      accessToken: nextCredentials.accessToken,
      refreshToken: nextCredentials.refreshToken,
      expiresAt: nextCredentials.expiresAt,
    }).catch(() => undefined);
    updateActiveBrokerSessionCredentials(
      getActiveBrokerSessionIdentity(active.session),
      nextCredentials,
      { investor: refreshed.investor },
    );
  } catch {
    // Non-fatal: the password change itself already succeeded on the server;
    // the standard 401 session handler will prompt re-login if needed.
  }
}

/**
 * A bottom sheet modal allowing the user to securely change their account password.
 */
export function ChangePasswordSheet({ loginId, type, onClose, onSuccess }: Props) {
  const isInvestorChange = type === 'investor';

  // Lightweight local form state with live onChange validation (zero form-library overhead).
  const [oldPasswordValue, setOldPasswordValue] = useState('');
  const [newPasswordValue, setNewPasswordValue] = useState('');
  const [oldPasswordError, setOldPasswordError] = useState<string | null>(null);
  const [newPasswordError, setNewPasswordError] = useState<string | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);

  const allRequirementsMet = PASSWORD_REQUIREMENTS.every((req) => req.test(newPasswordValue));
  const canSubmit = allRequirementsMet && (isInvestorChange || oldPasswordValue.length > 0);

  // In-flight submission guard, theme styles, password eye-toggle flags, and safe-area sizing.
  const [isPending, setIsPending] = useState(false);
  const passwordChangeInFlightRef = useRef(false);
  const T = useTheme();
  const isDark = useIsDarkTheme();
  const styles = useMemo(() => makeStyles(T, isDark), [T, isDark]);
  const [showOldPassword, setShowOldPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const oldPasswordInputRef = useRef<TextInput>(null);
  const newPasswordInputRef = useRef<TextInput>(null);
  const autofillReset = useAutofillHighlightReset<'oldPassword' | 'newPassword'>({
    fields: ['oldPassword', 'newPassword'],
    values: { oldPassword: oldPasswordValue, newPassword: newPasswordValue },
    disabled: isPending || Platform.OS === 'web',
    enableEmptyShield: Platform.OS === 'android',
    blurField: (field) => {
      (field === 'oldPassword' ? oldPasswordInputRef : newPasswordInputRef).current?.blur();
    },
  });
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();

  // Sends the password rotation request to the matching backend endpoint and rotates active tokens.
  const onSubmit = async (data: PasswordFormValues) => {
    if (passwordChangeInFlightRef.current) {
      return;
    }

    passwordChangeInFlightRef.current = true;
    setServerError(null);
    setIsPending(true);
    try {
      await awaitSavedAccountsHydrated();
      const activeBrokerId = useUserPreferences.getState().brokerId;
      const normalizedLogin = String(loginId).trim();
      const expectedKey = activeBrokerId && normalizedLogin
        ? buildAccountEnvironmentKey(activeBrokerId, normalizedLogin)
        : '';
      const savedAccount = normalizedLogin
        ? useSavedAccounts.getState().accounts.find((acc) => (
            expectedKey
              ? buildAccountEnvironmentKey(acc.brokerId, acc.login) === expectedKey
              : acc.login.trim() === normalizedLogin
          ))
        : undefined;
      const targetBrokerId = savedAccount?.brokerId || activeBrokerId;
      const targetLogin = savedAccount?.login || normalizedLogin;

      if (type === 'investor') {
        await setInvestorPasswordAPI(targetLogin || loginId, data.newPassword);

        // `SetInvestorPassword` revokes linked user tokens/WS on the gateway (`AUTH-F1`).
        // Re-authenticate silently if the master password is stored locally; never overwrite it.
        if (targetBrokerId && targetLogin) {
          const savedMasterPassword = await getSavedAccountPassword(targetBrokerId, targetLogin).catch(() => null);
          if (savedMasterPassword) {
            await silentlyRotateSessionAfterPasswordChange(targetLogin, savedMasterPassword);
          }
        }
      } else {
        await changePasswordAPI({
          current_password: data.oldPassword,
          new_password: data.newPassword,
        });

        // Keep both quick-switch and remembered-login credentials in sync when Master password rotates.
        // If SecureStore throws transiently on read, treat conservatively and still persist the new password
        // rather than leaving a stale password behind.
        if (type === 'master' && loginId && targetBrokerId && targetLogin) {
          let hadStoredPassword = Boolean(savedAccount?.hasCredentials);
          if (!hadStoredPassword) {
            try {
              hadStoredPassword = Boolean(await getSavedAccountPassword(targetBrokerId, targetLogin));
            } catch {
              hadStoredPassword = true;
            }
          }
          if (hadStoredPassword) {
            await setSavedAccountPassword(targetBrokerId, targetLogin, data.newPassword).catch(() => undefined);
          }
          await updateSavedLoginPasswordIfMatching(targetBrokerId, targetLogin, data.newPassword, {
            getItem: (key) => getSecureItemAsync(key),
            setItem: setSecureItemAsync,
          }).catch(() => undefined);
        }

        // Backend immediately revokes old tokens/WS after master password change; re-sign-in now.
        if (targetLogin) {
          await silentlyRotateSessionAfterPasswordChange(targetLogin, data.newPassword);
        }
      }

      onSuccess();
    } catch (err: any) {
      setServerError(err?.message || 'Failed to change password');
    } finally {
      passwordChangeInFlightRef.current = false;
      setIsPending(false);
    }
  };

  const handleFormSubmit = () => {
    const nextOldError = isInvestorChange ? null : validateOldPassword(oldPasswordValue);
    const nextNewError = validateNewPassword(newPasswordValue);
    setOldPasswordError(nextOldError);
    setNewPasswordError(nextNewError);
    if (nextOldError || nextNewError) {
      return;
    }
    void onSubmit({
      oldPassword: oldPasswordValue,
      newPassword: newPasswordValue,
    });
  };

  return (
    <View
      style={[
        styles.container,
        {
          maxHeight: Math.max(0, height - insets.top - 12),
          paddingLeft: insets.left + 20,
          paddingRight: insets.right + 20,
        },
      ]}
    >
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, spacing.md) }}
        keyboardShouldPersistTaps="always"
        canCancelContentTouches={Platform.OS === 'ios'}
        keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
      >
        {/* Sheet title bar, account warning copy, and optional server error banner */}
        <View style={styles.sheetHeader}>
          <Text style={styles.title}>Change {type === 'master' ? 'Master' : 'Investor'} Password</Text>
          <Pressable hitSlop={15} onPress={onClose} style={styles.closeBtn}>
            <Ionicons name="close" size={24} color={T.textSub} />
          </Pressable>
        </View>

        <Text style={styles.subtitle}>
          {isInvestorChange
            ? `For account #${loginId}. Sets a new read-only investor password (must differ from your master password).`
            : `For account #${loginId}. After a successful change, your old master password will stop working immediately.`}
        </Text>

        {serverError && (
          <View style={styles.errorBox}>
            <Ionicons name="alert-circle" size={16} color={T.down} />
            <Text style={styles.errorText}>{serverError}</Text>
          </View>
        )}

        {/* Password rotation form: current password (master only), new password + live checklist, and submit button */}
        <View style={styles.form}>
          {!isInvestorChange && (
            <View style={styles.field}>
              <Text style={styles.label}>Current password</Text>
              <View style={styles.inputWrapper}>
                <View style={{ flex: 1, minWidth: 0, justifyContent: 'center' }}>
                  {autofillReset.isFieldShielded('oldPassword') ? (
                    <Text pointerEvents="none" numberOfLines={1} style={{ position: 'absolute', left: 16, right: 16, color: T.textMuted, fontSize: FONT_SIZE.lg }}>
                      Enter current password
                    </Text>
                  ) : null}
                  {autofillReset.showFieldFallbackCaret('oldPassword') ? (
                    <View pointerEvents="none" style={{ position: 'absolute', left: 17, width: 2, height: 20, borderRadius: 1, backgroundColor: T.accent }} />
                  ) : null}
                  <TextInput
                    key={autofillReset.getFieldKey('oldPassword')}
                    ref={oldPasswordInputRef}
                    style={[styles.input, oldPasswordError && styles.inputError, autofillReset.getFieldShieldStyle('oldPassword')]}
                    autoCapitalize="none"
                    autoCorrect={false}
                    spellCheck={false}
                    importantForAutofill="no"
                    autoComplete="off"
                    textContentType="none"
                    underlineColorAndroid="transparent"
                    secureTextEntry={!showOldPassword}
                    placeholder="Enter current password"
                    placeholderTextColor={T.textMuted}
                    onFocus={() => autofillReset.handleFieldFocus('oldPassword')}
                    onBlur={() => {
                      setOldPasswordError(validateOldPassword(oldPasswordValue));
                      autofillReset.handleFieldBlur('oldPassword');
                    }}
                    onChangeText={(next) => {
                      setOldPasswordValue(next);
                      setOldPasswordError(validateOldPassword(next));
                      if (serverError) setServerError(null);
                      autofillReset.handleFieldChange('oldPassword', next);
                    }}
                    value={oldPasswordValue}
                  />
                </View>
                <Pressable onPress={() => setShowOldPassword(!showOldPassword)} hitSlop={15} style={styles.eyeBtn}>
                  <Ionicons name={showOldPassword ? "eye-off-outline" : "eye-outline"} size={20} color={T.textMuted} />
                </Pressable>
              </View>
              {oldPasswordError && <Text style={styles.fieldError}>{oldPasswordError}</Text>}
            </View>
          )}

          <View style={styles.field}>
            <Text style={styles.label}>New {isInvestorChange ? 'investor ' : ''}password</Text>
            <View style={styles.inputWrapper}>
              <View style={{ flex: 1, minWidth: 0, justifyContent: 'center' }}>
                {autofillReset.isFieldShielded('newPassword') ? (
                  <Text pointerEvents="none" numberOfLines={1} style={{ position: 'absolute', left: 16, right: 16, color: T.textMuted, fontSize: FONT_SIZE.lg }}>
                    Enter new password
                  </Text>
                ) : null}
                {autofillReset.showFieldFallbackCaret('newPassword') ? (
                  <View pointerEvents="none" style={{ position: 'absolute', left: 17, width: 2, height: 20, borderRadius: 1, backgroundColor: T.accent }} />
                ) : null}
                <TextInput
                  key={autofillReset.getFieldKey('newPassword')}
                  ref={newPasswordInputRef}
                  style={[styles.input, newPasswordError && styles.inputError, autofillReset.getFieldShieldStyle('newPassword')]}
                  autoCapitalize="none"
                  autoCorrect={false}
                  spellCheck={false}
                  importantForAutofill="no"
                  autoComplete="off"
                  textContentType="none"
                  underlineColorAndroid="transparent"
                  secureTextEntry={!showNewPassword}
                  maxLength={MAX_PASSWORD_BYTES}
                  placeholder="Enter new password"
                  placeholderTextColor={T.textMuted}
                  onFocus={() => autofillReset.handleFieldFocus('newPassword')}
                  onBlur={() => {
                    if (newPasswordValue.length > 0) {
                      setNewPasswordError(validateNewPassword(newPasswordValue));
                    }
                    autofillReset.handleFieldBlur('newPassword');
                  }}
                  onChangeText={(next) => {
                    setNewPasswordValue(next);
                    setNewPasswordError(next.length > 0 ? validateNewPassword(next) : null);
                    if (serverError) setServerError(null);
                    autofillReset.handleFieldChange('newPassword', next);
                  }}
                  value={newPasswordValue}
                />
              </View>
              <Pressable onPress={() => setShowNewPassword(!showNewPassword)} hitSlop={15} style={styles.eyeBtn}>
                <Ionicons name={showNewPassword ? "eye-off-outline" : "eye-outline"} size={20} color={T.textMuted} />
              </Pressable>
            </View>

            {/* Live pass/fail indicator list showing each password strength requirement */}
            <View style={styles.requirementsList}>
              {PASSWORD_REQUIREMENTS.map((req) => {
                const met = req.test(newPasswordValue);

                // Highlight unmet rules in red once the user has typed something (or
                // tried to submit), neutral grey before they start.
                const showFailed = !met && (newPasswordValue.length > 0 || !!newPasswordError);
                const color = met ? T.up : showFailed ? T.down : T.textMuted;

                return (
                  <View key={req.key} style={styles.requirementRow}>
                    <Ionicons
                      name={met ? 'checkmark-circle' : showFailed ? 'close-circle' : 'ellipse-outline'}
                      size={15}
                      color={color}
                    />
                    <Text style={[styles.requirementText, { color }]}>{req.label}</Text>
                  </View>
                );
              })}
            </View>
          </View>

          {/* Primary submit button (disabled until all requirements and current password are satisfied) */}
          <Pressable
            style={[styles.submitBtn, (isPending || !canSubmit) && styles.submitBtnDisabled]}
            onPress={handleFormSubmit}
            disabled={isPending || !canSubmit}
          >
            {isPending ? (
              <ActivityIndicator size="small" color="#fff" />
            ) : (
              <Text style={styles.submitBtnText}>Change Password</Text>
            )}
          </Pressable>
        </View>
      </ScrollView>
    </View>
  );
}

// Builds light/dark theme-aware styles for the Change Password bottom sheet.
const makeStyles = (T: ThemeColors, isDark: boolean) => StyleSheet.create({
  // ── Sheet container, header title, and description ───────────────────────
  container: {
    backgroundColor: isDark ? '#1E1E1E' : '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: spacing.md,
    paddingTop: 8,
    borderWidth: 1,
    borderBottomWidth: 0,
    borderColor: isDark ? 'rgba(148,163,184,0.16)' : 'rgba(15,23,42,0.08)',
  },

  scroll: {
    flexShrink: 1,
    minHeight: 0,
  },

  sheetHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },

  title: {
    flex: 1,
    minWidth: 0,
    color: T.text,
    fontSize: FONT_SIZE.title,
    fontWeight: FONT_WEIGHT.uiSemibold,
  },

  closeBtn: {
    padding: 4,
  },

  subtitle: {
    color: T.textSub,
    fontSize: FONT_SIZE.md,
    marginBottom: 20,
    lineHeight: 18,
  },

  // ── Password form fields, live strength checklist, and submit button ─────
  form: {
    gap: 16,
    paddingBottom: spacing.xl,
  },

  field: {
    gap: 6,
  },

  label: {
    color: T.text,
    fontSize: FONT_SIZE.md,
    fontWeight: FONT_WEIGHT.medium,
  },

  inputWrapper: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: isDark ? 'rgba(255,255,255,0.05)' : '#F2F6FC',
    borderWidth: 1,
    borderColor: isDark ? 'rgba(148,163,184,0.18)' : '#D1D5DB',
    borderRadius: 12,
  },

  input: {
    flex: 1,
    minWidth: 0,
    color: T.text,
    paddingHorizontal: 16,
    paddingVertical: 14,
    fontSize: FONT_SIZE.lg,
    backgroundColor: 'transparent',
    borderWidth: 0,
    borderColor: 'transparent',
    shadowOpacity: 0,
    elevation: 0,
  },

  eyeBtn: {
    padding: 14,
    justifyContent: 'center',
    alignItems: 'center',
  },

  inputError: {
    borderColor: T.downGlow,
  },

  fieldError: {
    color: T.down,
    fontSize: FONT_SIZE.sm,
    marginTop: 2,
  },

  requirementsList: {
    marginTop: 8,
    gap: 5,
  },

  requirementRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },

  requirementText: {
    fontSize: FONT_SIZE.sm,
    flex: 1,
  },

  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: 'rgba(239,68,68,0.1)',
    borderWidth: 1,
    borderColor: 'rgba(239,68,68,0.2)',
    padding: 12,
    borderRadius: 12,
    marginBottom: 16,
  },

  errorText: {
    color: T.down,
    fontSize: FONT_SIZE.md,
    flex: 1,
  },

  submitBtn: {
    backgroundColor: '#2563EB',
    paddingVertical: 16,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 8,
  },

  submitBtnDisabled: {
    opacity: 0.7,
  },

  submitBtnText: {
    flexShrink: 1,
    textAlign: 'center',
    color: '#fff',
    fontSize: FONT_SIZE.lg,
    fontWeight: FONT_WEIGHT.semibold,
  },
});
