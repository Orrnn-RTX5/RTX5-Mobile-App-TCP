// =============================================================================
// FILE: src/state/investorPasswordPrompt.ts
//
// WHAT THIS FILE DOES (in simple words):
// Lightweight pub/sub controller for the "Login with User Password" popup
// shown whenever a user signed in with an investor (read-only) password tries
// to place, modify, or close a trade. Pure TypeScript (no React Native
// imports) so trade handlers and Node unit tests can invoke it directly.
// =============================================================================

type InvestorPasswordPromptListener = (visible: boolean) => void;

let promptVisible = false;
const promptListeners = new Set<InvestorPasswordPromptListener>();

function emitPromptVisibility(nextVisible: boolean): void {
  promptVisible = nextVisible;
  promptListeners.forEach((listener) => listener(nextVisible));
}

// Opens the Investor Password popup instructing the user to log in with a user password.
export function requestInvestorPasswordPrompt(): void {
  emitPromptVisibility(true);
}

// Closes the Investor Password popup.
export function dismissInvestorPasswordPrompt(): void {
  emitPromptVisibility(false);
}

// Returns whether the Investor Password popup is currently visible.
export function getInvestorPasswordPromptVisible(): boolean {
  return promptVisible;
}

// Subscribes to visibility changes and returns an unsubscribe cleanup function.
export function subscribeInvestorPasswordPrompt(
  listener: InvestorPasswordPromptListener,
): () => void {
  promptListeners.add(listener);

  return () => {
    promptListeners.delete(listener);
  };
}
