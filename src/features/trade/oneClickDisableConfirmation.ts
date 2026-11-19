// =============================================================================
// FILE: src/features/trade/oneClickDisableConfirmation.ts
//
// WHAT THIS FILE DOES (in simple words):
// Handles the toggle confirmation logic for the "One-Click Trading" setting.
// Turning One-Click Trading ON takes effect immediately, while turning it OFF
// pops up a confirmation alert first so the user does not accidentally disable
// fast trade placement.
// =============================================================================

// Default English title and body copy displayed before disabling One-Click Trading.
export const ONE_CLICK_DISABLE_TITLE = 'Disable One-Click Trading?';

export const ONE_CLICK_DISABLE_MESSAGE =
  'One-Click Trading places trades faster with fewer taps. Are you sure you want to disable it?';

// Translation helper signature passed in from the caller's i18n hook.
type Translate = (value: string) => string;

// Button definition forwarded to either a native alert or our custom confirmation popup.
export type OneClickDisableAlertButton = {
  text: string;
  style?: 'default' | 'cancel' | 'destructive';
  onPress?: () => void;
};

// Callback signature used to present the disable confirmation prompt.
type ShowAlert = (
  title: string,
  message: string,
  buttons: OneClickDisableAlertButton[],
) => void;

// Inputs needed to process a One-Click Trading toggle change safely.
type RequestOneClickPreferenceChangeOptions = {
  nextEnabled: boolean;
  translate: Translate;
  commit: (enabled: boolean) => void;
  showAlert: ShowAlert;
};

// Enables One-Click immediately, or opens a confirmation prompt before turning it off.
/** Keeps the controlled switch enabled until the user confirms disabling it. */
export function requestOneClickPreferenceChange({
  nextEnabled,
  translate,
  commit,
  showAlert,
}: RequestOneClickPreferenceChangeOptions): void {
  // Turning One-Click ON needs no extra confirmation step.
  if (nextEnabled) {
    commit(true);
    return;
  }

  // Turning One-Click OFF waits for explicit user confirmation before committing `false`.
  showAlert(
    translate(ONE_CLICK_DISABLE_TITLE),
    translate(ONE_CLICK_DISABLE_MESSAGE),
    [
      { text: translate('Cancel'), style: 'cancel' },
      { text: translate('OK'), onPress: () => commit(false) },
    ],
  );
}
