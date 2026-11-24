// =============================================================================
// FILE: src/features/auth/autofillHighlightReset.ts
//
// WHAT THIS FILE DOES (in simple words):
// Removes the persistent OS autofill highlight tint ("yellow/grey shadow") that
// Android (`android:autofilledHighlight`) and iOS (`UITextField` AutoFill tint)
// paint over credential inputs whenever the user fills a saved password from
// Google Password Manager, Gboard, Samsung Pass, or iOS Passwords.
//
// HOW IT WORKS:
// 1. `shouldClearAutofillHighlight(previousValue, nextValue)` detects bulk text
//    insertions (2+ characters inserted at once, or an identical re-fill from a
//    password manager) while ignoring single-character manual typing and
//    deletions.
// 2. `useAutofillHighlightReset` synchronously resets autofilled credential
//    fields on the very same React commit (0 ms delay) — or batches over an
//    optional positive `delayMs` — blurs any focused native input cleanly, and
//    increments each affected `TextInput`'s React `key`.
// 3. Mounting a fresh native `ReactEditText` / `RCTUITextField` with the exact
//    same controlled `value` resets Android's `mAutofilled` flag and iOS's
//    AutoFill background tint without requiring a native binary rebuild (100%
//    OTA-safe).
// =============================================================================

import { useCallback, useEffect, useRef, useState } from 'react';
import { useAppForeground } from '../../hooks/useAppForeground';

// Immediate synchronous reset (0 ms) so React batches the fresh native
// TextInput mount into the very same commit as the autofilled onChangeText
// state update, avoiding any artificial delay before clearing OS highlight state.
export const AUTOFILL_HIGHLIGHT_RESET_DELAY_MS = 0;

// Near-zero opacity applied to empty Android credential TextInputs so Android's
// AutofillManager still treats the native EditText as visible & autofillable
// (alpha > 0), while Android's translucent yellow `autofilledHighlight`
// (#4DFFEE00) scales down to ~0.15% (< 0.4/255 = 0 RGB delta) during the
// ~280 ms Google Password Manager AutofillTransparentActivity transition.
export const ANDROID_EMPTY_AUTOFILL_SHIELD_OPACITY = 0.005;

const FALLBACK_CARET_BLINK_MS = 530;

/**
 * Returns true when an `onChangeText` transition looks like an OS saved-password
 * autofill (multi-character bulk insertion or identical re-fill), and false for
 * normal single-character typing or deletions.
 */
export function shouldClearAutofillHighlight(
  previousValue: string,
  nextValue: string,
): boolean {
  if (!nextValue || nextValue.length < 2) {
    return false;
  }

  // Native autofill can re-apply the same saved value and re-enable the OS
  // autofill highlight tint even when the string did not change.
  if (nextValue === previousValue) {
    return true;
  }

  let prefix = 0;
  const minLen = Math.min(previousValue.length, nextValue.length);
  while (
    prefix < minLen &&
    previousValue.charCodeAt(prefix) === nextValue.charCodeAt(prefix)
  ) {
    prefix += 1;
  }

  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    previousValue.charCodeAt(previousValue.length - 1 - suffix) ===
    nextValue.charCodeAt(nextValue.length - 1 - suffix)
  ) {
    suffix += 1;
  }

  const insertedCount = nextValue.length - prefix - suffix;
  return insertedCount >= 2;
}

export type AutofillResetTimerApi = Readonly<{
  setTimeout: (callback: () => void, delayMs: number) => ReturnType<typeof setTimeout>;
  clearTimeout: (handle: ReturnType<typeof setTimeout>) => void;
}>;

export type AutofillHighlightResetController<K extends string> = Readonly<{
  syncValues: (values: Partial<Record<K, string>>) => void;
  handleChange: (field: K, nextValue: string) => boolean;
  flush: (field?: K) => boolean;
  cancel: () => void;
}>;

/**
 * Pure stateful coordinator behind `useAutofillHighlightReset`. Kept framework-free
 * so unit tests can verify batching, debounce cancellation, sibling credential
 * clearing, and cleanup deterministically.
 */
export function createAutofillHighlightResetController<K extends string>(options: {
  fields: readonly K[];
  delayMs?: number;
  onResetFields: (fields: K[]) => void;
  timers?: AutofillResetTimerApi;
}): AutofillHighlightResetController<K> {
  const delayMs = options.delayMs ?? AUTOFILL_HIGHLIGHT_RESET_DELAY_MS;
  const timers: AutofillResetTimerApi = options.timers ?? {
    setTimeout: (cb, ms) => setTimeout(cb, ms),
    clearTimeout: (id) => clearTimeout(id),
  };

  const latestValues = new Map<K, string>();
  for (const field of options.fields) {
    latestValues.set(field, '');
  }

  const pendingFields = new Set<K>();
  let timer: ReturnType<typeof setTimeout> | null = null;

  const clearTimer = () => {
    if (timer !== null) {
      timers.clearTimeout(timer);
      timer = null;
    }
  };

  const commitPending = (): boolean => {
    clearTimer();
    if (pendingFields.size === 0) {
      return false;
    }

    // When OS autofill fills a credential pair (e.g. saved login + password),
    // also clear any populated sibling credential field whose text matched what
    // was already typed (iOS can tint it without firing onChangeText).
    const toReset = new Set<K>(pendingFields);
    for (const field of options.fields) {
      const value = latestValues.get(field) ?? '';
      if (value.length > 0) {
        toReset.add(field);
      }
    }

    pendingFields.clear();
    options.onResetFields(Array.from(toReset));
    return true;
  };

  return {
    syncValues(values) {
      for (const field of options.fields) {
        const value = values[field];
        if (typeof value === 'string') {
          latestValues.set(field, value);
        }
      }
    },

    handleChange(field, nextValue) {
      const previousValue = latestValues.get(field) ?? '';
      latestValues.set(field, nextValue);

      if (!shouldClearAutofillHighlight(previousValue, nextValue)) {
        // Manual single-character edits clear OS autofill highlights natively;
        // drop any queued remount for this field so active typing is never interrupted.
        pendingFields.delete(field);
        if (pendingFields.size === 0) {
          clearTimer();
        }
        return false;
      }

      pendingFields.add(field);
      clearTimer();
      if (delayMs <= 0) {
        commitPending();
        return true;
      }

      timer = timers.setTimeout(() => {
        timer = null;
        commitPending();
      }, delayMs);

      return true;
    },

    flush(field) {
      if (field !== undefined && !pendingFields.has(field)) {
        return false;
      }
      return commitPending();
    },

    cancel() {
      pendingFields.clear();
      clearTimer();
    },
  };
}

export type UseAutofillHighlightResetOptions<K extends string> = Readonly<{
  fields: readonly K[];
  values: Partial<Record<K, string>>;
  disabled?: boolean;
  enableEmptyShield?: boolean;
  blurField?: (field: K) => void;
}>;

/**
 * React hook that remounts credential `TextInput` instances cleanly right after
 * OS saved-password autofill so Android/iOS autofill highlight shadows disappear,
 * and optionally shields empty Android inputs at near-zero opacity during the
 * native AutofillTransparentActivity window so zero yellow frames flash.
 */
export function useAutofillHighlightReset<K extends string>({
  fields,
  values,
  disabled = false,
  enableEmptyShield = false,
  blurField,
}: UseAutofillHighlightResetOptions<K>) {
  const [generations, setGenerations] = useState<Partial<Record<K, number>>>({});
  const [focusedField, setFocusedField] = useState<K | null>(null);
  const [caretVisible, setCaretVisible] = useState(true);
  const blurFieldRef = useRef(blurField);
  blurFieldRef.current = blurField;
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;

  const controllerRef = useRef<AutofillHighlightResetController<K> | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = createAutofillHighlightResetController<K>({
      fields,
      onResetFields: (targetFields) => {
        if (disabledRef.current) {
          return;
        }
        for (const field of targetFields) {
          blurFieldRef.current?.(field);
        }
        setGenerations((prev) => {
          const next: Partial<Record<K, number>> = { ...prev };
          for (const field of targetFields) {
            next[field] = (prev[field] ?? 0) + 1;
          }
          return next;
        });
      },
    });
  }

  controllerRef.current.syncValues(values);

  const appForeground = useAppForeground();
  const focusedFieldValue = focusedField !== null ? (values[focusedField] ?? '') : '';
  const needsFallbackCaret =
    enableEmptyShield && !disabled && appForeground && focusedField !== null && focusedFieldValue.length === 0;

  useEffect(() => {
    if (!needsFallbackCaret) {
      setCaretVisible(true);
      return;
    }
    setCaretVisible(true);
    const interval = setInterval(() => {
      setCaretVisible((prev) => !prev);
    }, FALLBACK_CARET_BLINK_MS);
    return () => clearInterval(interval);
  }, [needsFallbackCaret]);

  useEffect(() => {
    if (disabled) {
      controllerRef.current?.cancel();
      setFocusedField(null);
    }
  }, [disabled]);

  useEffect(() => () => {
    controllerRef.current?.cancel();
  }, []);

  const handleFieldChange = useCallback((field: K, nextValue: string) => {
    if (disabledRef.current) {
      return;
    }
    controllerRef.current?.handleChange(field, nextValue);
  }, []);

  const flushField = useCallback((field?: K) => {
    if (disabledRef.current) {
      return;
    }
    controllerRef.current?.flush(field);
  }, []);

  const handleFieldFocus = useCallback((field: K) => {
    setFocusedField(field);
  }, []);

  const handleFieldBlur = useCallback((field: K) => {
    setFocusedField((prev) => (prev === field ? null : prev));
    if (disabledRef.current) {
      return;
    }
    controllerRef.current?.flush(field);
  }, []);

  const isFieldShielded = (field: K): boolean =>
    enableEmptyShield && !disabled && (values[field] ?? '').length === 0;

  return {
    getFieldKey: (field: K) => `${field}-${generations[field] ?? 0}`,
    handleFieldChange,
    flushField,
    handleFieldFocus,
    handleFieldBlur,
    isFieldShielded,
    getFieldShieldStyle: (field: K) =>
      isFieldShielded(field) ? { opacity: ANDROID_EMPTY_AUTOFILL_SHIELD_OPACITY } : undefined,
    showFieldFallbackCaret: (field: K) =>
      isFieldShielded(field) && focusedField === field && caretVisible,
  };
}
