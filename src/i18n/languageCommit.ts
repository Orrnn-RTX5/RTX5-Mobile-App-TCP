// =============================================================================
// FILE: src/i18n/languageCommit.ts
//
// WHAT THIS FILE DOES (in simple words):
// Delays saving a new app language choice by one screen-paint frame so tapping
// a language row shows the checkmark immediately before every screen across the
// app re-renders with translated text.
//
// WORDS USED:
// - i18n: "internationalization" — translating the app into multiple languages.
// - requestAnimationFrame: browser/RN timer that runs right before the next
//   visual frame paints on screen.
// =============================================================================

import type { LanguageCode } from '../state/userPreferences/types';
import {
  evictUnusedTranslationDictionaries,
  normalizeLanguageCode,
} from './translations';

type LanguageCommit = (language: LanguageCode) => void;

let pendingLanguage: LanguageCode | null = null;
let pendingCommit: LanguageCommit | null = null;
let commitScheduled = false;
let commitHandle: { cancel: () => void } | null = null;

/**
 * Queue a language preference write for the next paint, not the press frame.
 *
 * Every `useTranslation()` consumer re-renders when preferences.language changes
 * (tabs, sidebar, chart, settings hosts, etc.). Doing that in the same turn as
 * a Language Preference row tap freezes the checkmark and makes the switch feel
 * multi-frame slow. Optimistic UI paints first; the global re-translate follows.
 */
export function scheduleLanguagePreferenceCommit(
  language: unknown,
  commit: LanguageCommit,
): void {
  pendingLanguage = normalizeLanguageCode(language);
  pendingCommit = commit;
  if (commitScheduled) {
    return;
  }

  commitScheduled = true;

  const runCommit = () => {
    commitScheduled = false;
    commitHandle = null;
    const next = pendingLanguage;
    const apply = pendingCommit;
    pendingLanguage = null;
    pendingCommit = null;
    if (!next || !apply) {
      return;
    }

    // Drop any previous non-English locale dictionary before committing the
    // new language so switching locales does not stack multiple tables in RAM.
    evictUnusedTranslationDictionaries(next);
    apply(next);
  };

  const usingRaf = typeof globalThis.requestAnimationFrame === 'function';
  const scheduleAfterFrame = usingRaf
    ? globalThis.requestAnimationFrame
    : (callback: FrameRequestCallback) =>
        setTimeout(() => callback(Date.now()), 16) as unknown as number;

  // One paint frame so the language list can flip the checkmark, then commit
  // on a macrotask so React finishes the press-frame render first.
  const frameId = scheduleAfterFrame(() => {
    const timerId = setTimeout(runCommit, 0);
    commitHandle = {
      cancel: () => {
        clearTimeout(timerId);
      },
    };
  });

  commitHandle = {
    cancel: () => {
      if (usingRaf && typeof globalThis.cancelAnimationFrame === 'function') {
        globalThis.cancelAnimationFrame(frameId as number);
      } else {
        clearTimeout(frameId as unknown as ReturnType<typeof setTimeout>);
      }
    },
  };
}

/** Drop a queued commit without applying it (e.g. user re-selected current lang). */
export function cancelPendingLanguagePreferenceCommit(): void {
  pendingLanguage = null;
  pendingCommit = null;
  commitScheduled = false;
  commitHandle?.cancel();
  commitHandle = null;
}

/** Apply any queued language now (call on unmount so a fast back still persists). */
export function flushPendingLanguagePreferenceCommit(): void {
  const next = pendingLanguage;
  const apply = pendingCommit;
  cancelPendingLanguagePreferenceCommit();
  if (next && apply) {
    evictUnusedTranslationDictionaries(next);
    apply(next);
  }
}
