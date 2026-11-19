// =============================================================================
// FILE: src/features/trade/summaryViewport.ts
//
// WHAT THIS FILE DOES (in simple words):
// Decides whether the Trade screen's account summary header should scroll along
// with the positions list instead of staying pinned at the top, so smaller
// screens or large accessibility font sizes always leave room to read trades.
// =============================================================================

// Returns true when scaled viewport height is under 500px and pinning the header would crowd the list.
/** Keep account summaries scrollable when pinned chrome would crowd the list. */
export function shouldScrollTradingSummary(layout: Readonly<{
  availableHeight: number;
  fontScale: number;
}>): boolean {
  return layout.availableHeight / Math.max(1, layout.fontScale) < 500;
}
