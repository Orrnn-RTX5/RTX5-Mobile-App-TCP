// =============================================================================
// FILE: src/features/auth/investorReadOnlyLoginModel.ts
//
// Pure, React-Native-free types and formatters for the Read-Only Login
// (Investor Password) confirmation dialog so unit tests can import and verify
// the logic directly in Node without loading native UI modules.
// =============================================================================

export type InvestorReadOnlyLoginPrompt = Readonly<{
  accountLogin: string;
  brokerName: string;
}>;

export type InvestorReadOnlyLoginDecision = 'confirm' | 'use-master' | 'dismiss';

/**
 * Formats the subtitle shown beneath "Read-Only Login (Investor Password)":
 * e.g. `"Account #200005 · Flexy Markets"`.
 */
export function formatInvestorLoginAccountSubtitle(
  accountLogin: string,
  brokerName: string,
): string {
  const loginPart = accountLogin.trim() ? `Account #${accountLogin.trim()}` : '';
  const brokerPart = brokerName.trim();
  if (loginPart && brokerPart) {
    return `${loginPart} · ${brokerPart}`;
  }
  return loginPart || brokerPart;
}
