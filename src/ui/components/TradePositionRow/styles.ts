// =============================================================================
// FILE: src/ui/components/TradePositionRow/styles.ts
//
// What this file does in the UI (in simple words):
// Defines the complete React Native StyleSheet (`tradePositionRowStyles`) for an
// Open Position card on the Trade screen, organized into 4 visual regions:
//
// 1. Card Shell & Elevation (`row`, `rowPressed`, `shadowLight`, `shadowDark`):
//    Rounded 16px card with 1px border, outer list spacing, subtle press-opacity
//    feedback, and theme-appropriate drop shadows.
// 2. Collapsed Position Summary (`headerRow`, `leftCol`, `symbolLine`, `ticketId`,
//    `symbol`, `sideBadge`, `sideText`, `volume`, `priceLeft`, `price`, `arrow`,
//    `rightCol`, `pnl`, `dateRight`, `slTpRow`, `slTpBadge`, `slTpText`):
//    Left column stacks `#ticketId`, `SYMBOL + buy/sell badge + volume`, and
//    `openPrice -> livePrice` along one shared left edge; right column stacks
//    live tabular P/L and open timestamp; bottom pill row shows active SL/TP.
// 3. Expanded 2x2 Details Grid (`expandedSection`, `detailGrid`, `detailGridLast`,
//    `detailCell`, `detailLabel`, `detailValue`, `limitsValue`, `modBadge`, `modBadgeIcon`):
//    Revealed on tap; lays out two 2-column rows for `Limits`, `OPEN`, `Swap`,
//    and `Ticket`.
// 4. Swipe-to-Reveal Action Drawer (`overlayMenu`, `actionBtnContainer`,
//    `actionBtnPressable`, `actionBtn`, `actionBtnPressed`, `actionBtnDisabled`):
//    270px right-anchored overlay holding up to six 44x44px touch targets with
//    38x38px circular icon buttons inside.
// =============================================================================

// Import React Native's StyleSheet API to compile static UI styles.
import { StyleSheet } from 'react-native';

// Import shared spacing tokens (`sm`, `md`, etc.) from the design system.
import { spacing } from '../../theme/index';

// Compiled StyleSheet shared by `TradePositionRow.tsx` and `OverlayActions.tsx`.
export const tradePositionRowStyles = StyleSheet.create({
  // Outer rounded card container for each open position in the Trade list.
  row: {
    // Horizontal margin on left and right so the card sits inset from screen edges.
    marginHorizontal: spacing.md,

    // Vertical gap separating this card from the card above it.
    marginTop: spacing.sm,

    // 12px top inner padding inside the card.
    paddingTop: 12,

    // 10px bottom inner padding inside the card.
    paddingBottom: 10,

    // Horizontal inner padding on left and right of card content.
    paddingHorizontal: spacing.md,

    // Smooth 16px rounded corners on the position card.
    borderRadius: 16,

    // 1px perimeter border around the card (colored dynamically via theme tokens).
    borderWidth: 1,
  },

  // Press feedback kept at full opacity (1) with no scale transform or shadow
  // so tapping a card to expand/collapse never flashes a dark shadow box.
  rowPressed: {
    // Keep full 100% opacity when pressed so no shadow/dimming artifact appears on tap.
    opacity: 1,
  },

  // Zeroed shadow preset for Light Mode so tapping or expanding a card never renders a shadow artifact.
  shadowLight: {
    // Transparent shadow color so no halo appears around the card.
    shadowColor: 'transparent',

    // Zero shadow offset.
    shadowOffset: { width: 0, height: 0 },

    // Zero shadow opacity on iOS.
    shadowOpacity: 0,

    // Zero blur radius on iOS.
    shadowRadius: 0,

    // Zero elevation on Android so LayoutAnimation expand/collapse never draws an elevation shadow polygon.
    elevation: 0,
  },

  // Zeroed shadow preset for Dark Mode so tapping or expanding a card never renders a shadow artifact.
  shadowDark: {
    // Transparent shadow color so no dark halo appears around the card.
    shadowColor: 'transparent',

    // Zero shadow offset.
    shadowOffset: { width: 0, height: 0 },

    // Zero shadow opacity on iOS.
    shadowOpacity: 0,

    // Zero blur radius on iOS.
    shadowRadius: 0,

    // Zero elevation on Android so LayoutAnimation expand/collapse never draws an elevation shadow polygon.
    elevation: 0,
  },

  // Full-width pressable body area wrapping the collapsed summary content.
  body: {
    // Span 100% of the card's inner width.
    width: '100%',
  },

  // Top two-column row placing `leftCol` (symbol/prices) opposite `rightCol` (P/L & timestamp).
  headerRow: {
    // Lay out left and right columns side by side horizontally.
    flexDirection: 'row',

    // Push left column to the start and right column to the far right edge.
    justifyContent: 'space-between',

    // Align both columns to their top edges.
    alignItems: 'flex-start',

    // Keep at least 8px horizontal clearance between left and right columns.
    gap: 8,
  },

  // Vertical stack: ticket, symbol row, open-price row — same left edge (x).
  leftCol: {
    // Take remaining horizontal space to the left of the P/L column.
    flex: 1,

    // Allow text children to shrink and ellipsize instead of overflowing flex bounds.
    minWidth: 0,

    // Align ticket ID, symbol row, and price row along the exact same left x-coordinate.
    alignItems: 'flex-start',

    // 4px vertical spacing between the stacked left-column lines.
    gap: 4,
  },

  // Horizontal line containing `SYMBOL`, the colored `buy`/`sell` badge, and lot `volume`.
  symbolLine: {
    // Lay out symbol, side badge, and volume horizontally.
    flexDirection: 'row',

    // Vertically center the badge and volume text against the 16px symbol text.
    alignItems: 'center',

    // 6px horizontal gap between symbol, side badge, and volume.
    gap: 6,

    // Allow long symbol names to truncate cleanly inside flex layout.
    minWidth: 0,

    // No extra left padding — starts at the same x as ticketId and open price.
    alignSelf: 'stretch',
  },

  // Muted `#ticketId` label rendered at the top of the left column.
  ticketId: {
    // Compact 11px font size for the position ticket number.
    fontSize: 11,

    // Medium (500) font weight.
    fontWeight: '500',

    // Fixed-width tabular numerals so ticket digits align cleanly across rows.
    fontVariant: ['tabular-nums'],

    // Zero extra letter spacing.
    letterSpacing: 0,

    // In-flow (not absolute) so it shares the left column edge with symbol/price.
    textAlign: 'left',
  },

  // Primary instrument symbol text (e.g., "EURUSD", "BTCUSD").
  symbol: {
    // Prominent 16px font size for the trading symbol.
    fontSize: 16,

    // Semi-bold (600) weight so the symbol is the primary visual anchor.
    fontWeight: '600',

    // Always display symbols in uppercase letters.
    textTransform: 'uppercase',

    // Tight 0px letter spacing.
    letterSpacing: 0,

    // Allow the symbol text to shrink/truncate if the row is narrow.
    flexShrink: 1,
  },

  // Colored pill container for the position side (`buy` in blue tint, `sell` in red tint).
  sideBadge: {
    // Subtle 3px rounded corners on the side badge.
    borderRadius: 3,

    // 6px left/right padding inside the pill.
    paddingHorizontal: 6,

    // 2px top/bottom padding inside the pill.
    paddingVertical: 2,

    // Never shrink or clip the `buy` / `sell` badge.
    flexShrink: 0,
  },

  // Label text inside `sideBadge` ("buy" or "sell").
  sideText: {
    // Compact 11px badge font size.
    fontSize: 11,

    // Semi-bold (600) weight for clear legibility against the tinted pill.
    fontWeight: '600',

    // Render side label in lowercase ("buy" / "sell") matching MT5 style.
    textTransform: 'lowercase',

    // Zero letter spacing.
    letterSpacing: 0,
  },

  // Position lot size text (e.g., "0.10") shown next to the `buy`/`sell` badge.
  volume: {
    // 13px font size for lot volume.
    fontSize: 13,

    // Medium (500) font weight.
    fontWeight: '500',

    // Keep the volume number from shrinking or truncating.
    flexShrink: 0,
  },

  // Live floating Profit/Loss readout on the top-right of the card (e.g., "+12.50 USD").
  pnl: {
    // Reserve at least 110px width so live tick updates don't jitter adjacent layout.
    minWidth: 110,

    // Cap width at 140px (`adjustsFontSizeToFit` scales down very large P/L strings).
    maxWidth: 140,

    // Right-align the P/L value against the card's right edge.
    textAlign: 'right',

    // 16px font size matching the symbol's visual weight.
    fontSize: 16,

    // Semi-bold (600) weight so profit/loss stands out clearly.
    fontWeight: '600',

    // Zero extra letter spacing.
    letterSpacing: 0,

    // Monospaced digit widths so rapidly ticking P/L decimals never shift horizontally.
    fontVariant: ['tabular-nums'],
  },

  // Optional standalone price row layout helper.
  priceRow: {
    // 8px top margin.
    marginTop: 8,

    // Horizontal flex direction.
    flexDirection: 'row',

    // Vertically center price items.
    alignItems: 'center',

    // Space items between left and right edges.
    justifyContent: 'space-between',
  },

  // Horizontal row inside `leftCol` displaying `openPrice -> livePrice`.
  priceLeft: {
    // Lay out open price, forward arrow icon, and live price in a horizontal line.
    flexDirection: 'row',

    // Vertically center the arrow icon between the two prices.
    alignItems: 'center',

    // 3px gap between price text and arrow.
    gap: 3,

    // Allow shrinking within the left column bounds.
    minWidth: 0,

    // Same left edge as ticketId / symbolLine.
    alignSelf: 'stretch',
  },

  // Typography for both `openPrice` and `livePrice` in the `openPrice -> livePrice` line.
  price: {
    // 13px font size for prices.
    fontSize: 13,

    // Medium (500) font weight.
    fontWeight: '500',

    // Tabular numerals prevent horizontal jitter as `livePrice` ticks.
    fontVariant: ['tabular-nums'],

    // Prevent price numbers from being squeezed.
    flexShrink: 0,
  },

  // Spacing for the `->` (`arrow-forward-outline`) icon between open price and live price.
  arrow: {
    // 2px extra breathing room on left and right of the arrow icon.
    marginHorizontal: 2,

    // Never shrink the arrow icon.
    flexShrink: 0,
  },

  // Broker open timestamp displayed below the P/L value in the right column.
  dateRight: {
    // 12px secondary font size.
    fontSize: 12,

    // Medium (500) font weight.
    fontWeight: '500',

    // Right-align timestamp under the P/L readout.
    textAlign: 'right',

    // Tabular numerals for date and time digits.
    fontVariant: ['tabular-nums'],

    // 4px vertical gap below the P/L text.
    marginTop: 4,
  },

  // Right-hand column container holding live P/L on top and broker open time below.
  rightCol: {
    // Right-align all children (`pnl` and `dateRight`).
    alignItems: 'flex-end',

    // Pack children at the top of the column.
    justifyContent: 'flex-start',

    // Never allow the P/L column to be crushed by long left-column text.
    flexShrink: 0,
  },

  // Optional inline row below the header showing active `SL` and `TP` badges when set.
  slTpRow: {
    // Place SL and TP pills side by side horizontally.
    flexDirection: 'row',

    // Vertically center the pills.
    alignItems: 'center',

    // Pack pills starting from the left edge.
    justifyContent: 'flex-start',

    // 16px horizontal separation between the SL badge and TP badge.
    gap: 16,

    // 8px space below the main header row.
    marginTop: 8,

    // 8px space below the subtle top divider line.
    paddingTop: 8,

    // 1px hairline divider separating the SL/TP bar from the main row above.
    borderTopWidth: 1,

    // Faint neutral translucent divider color.
    borderTopColor: 'rgba(150,150,150,0.1)',
  },

  // Subtle rounded pill container for an individual inline `SL` or `TP` readout.
  slTpBadge: {
    // 2px top/bottom padding inside the badge.
    paddingVertical: 2,

    // 4px left/right padding inside the badge.
    paddingHorizontal: 4,

    // 4px rounded corners.
    borderRadius: 4,

    // Very subtle 5% neutral gray tint fill.
    backgroundColor: 'rgba(150,150,150,0.05)',
  },

  // Typography for the inline `SL <price>` and `TP <price>` pill labels.
  slTpText: {
    // Compact 11px font size.
    fontSize: 11,

    // Semi-bold (600) weight.
    fontWeight: '600',

    // Tabular numerals for price alignment.
    fontVariant: ['tabular-nums'],

    // Zero letter spacing.
    letterSpacing: 0,
  },

  /* ── Expanded Details ── */
  // Wrapper revealed below the summary when the user taps the card to expand details.
  expandedSection: {
    // 12px margin separating the expanded section from the collapsed summary above.
    marginTop: 12,

    // 12px padding below the top divider line.
    paddingTop: 12,

    // 1px top border separating the expanded details grid from the summary header.
    borderTopWidth: 1,
  },

  // Single 2-column horizontal row inside the expanded details section (2 rows total).
  detailGrid: {
    // Lay out the 2 detail cells side by side horizontally.
    flexDirection: 'row',

    // Horizontal spacing separating the 2 columns so values never collide.
    gap: 12,

    // 8px vertical spacing below each 2-column grid row.
    marginBottom: 8,
  },

  // Removes trailing bottom margin on the final row of the expanded details grid.
  detailGridLast: {
    marginBottom: 0,
  },

  // Individual column cell inside `detailGrid` (each takes 1/2 of the row width).
  detailCell: {
    // Equal 1/2 width share across the 2 columns.
    flex: 1,

    // Allow text children to shrink cleanly inside flex columns.
    minWidth: 0,
  },

  // Uppercase muted caption above each expanded metric (e.g., "LIMITS", "OPEN", "SWAP", "TICKET").
  detailLabel: {
    // Compact 10px caption font size.
    fontSize: 10,

    // Semi-bold (600) weight.
    fontWeight: '600',

    // Zero letter spacing.
    letterSpacing: 0,

    // Render all metric labels in uppercase.
    textTransform: 'uppercase',

    // 2px gap between the uppercase label and its value below.
    marginBottom: 2,
  },

  // Primary value text inside each expanded detail cell.
  detailValue: {
    // 13px value font size.
    fontSize: 13,

    // Semi-bold (600) weight.
    fontWeight: '600',

    // Tabular numerals so numeric values align cleanly.
    fontVariant: ['tabular-nums'],
  },

  // Line-height override for the tappable `Limits` (`SL ... / TP ...`) value in the expanded grid so 2-line wrapping stays legible.
  limitsValue: {
    lineHeight: 18,
  },

  // Optional badge style for modification indicators inside the expanded section.
  modBadge: {
    // Horizontal layout for icon + label.
    flexDirection: 'row',

    // Vertically center badge content.
    alignItems: 'center',

    // 6px gap between icon and text.
    gap: 6,

    // 5px vertical padding.
    paddingVertical: 5,

    // 8px horizontal padding.
    paddingHorizontal: 8,

    // 6px rounded corners.
    borderRadius: 6,

    // Subtle 8% neutral gray fill.
    backgroundColor: 'rgba(150,150,150,0.08)',

    // Hug content width on the left edge.
    alignSelf: 'flex-start',

    // 1px border around the badge.
    borderWidth: 1,

    // Subtle 20% gray border color.
    borderColor: 'rgba(150,150,150,0.2)',

    // 2px top margin.
    marginTop: 2,
  },

  // Icon style inside `modBadge`.
  modBadgeIcon: {
    // 12px icon size.
    fontSize: 12,

    // Muted gray icon color.
    color: 'rgba(150,150,150,0.8)',
  },

  // Absolute-positioned right-hand swipe drawer container (`OverlayActions`).
  overlayMenu: {
    // Float over the right side of the card inside the clipping wrapper.
    position: 'absolute',

    // Stretch from the top edge of the card.
    top: 0,

    // Stretch to the bottom edge of the card.
    bottom: 0,

    // Anchor to the right edge of the card (`translateX` slides it in and out).
    right: 0,

    // Fixed 270px drawer width (fits up to six 44px button containers + 4px left padding).
    width: 270,

    // Lay out circular action buttons in a horizontal row.
    flexDirection: 'row',

    // Center the buttons vertically within the card height.
    alignItems: 'center',

    // Pack buttons starting from the left edge of the drawer.
    justifyContent: 'flex-start',

    // 4px inner clearance after the left divider border.
    paddingLeft: 4,

    // 1px vertical border on the left edge of the swipe drawer.
    borderLeftWidth: 1,

    // Leftward drop-shadow casting onto the underlying card content.
    shadowColor: '#000',

    // Cast shadow 4px to the left.
    shadowOffset: { width: -4, height: 0 },

    // 10% shadow opacity on iOS.
    shadowOpacity: 0.1,

    // 8px shadow blur radius.
    shadowRadius: 8,

    // 4dp elevation on Android.
    elevation: 4,

    // Stack above the card body and expanded details section.
    zIndex: 100,
  },

  // Outer 44x44px touch target box for each button in the swipe drawer.
  actionBtnContainer: {
    // Six non-overlapping 44px targets fit within the existing swipe drawer.
    width: 44,
    height: 44,
    marginLeft: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },

  // Circular clip radius on the 44x44px pressable touch container.
  actionBtnPressable: {
    borderRadius: 24,
  },

  // Inner visible 38x38px circular button badge centered inside `actionBtnContainer`.
  actionBtn: {
    width: 38,
    height: 38,

    // Half of 38px (19px) to form a perfect circle.
    borderRadius: 19,

    // Center the Ionicons glyph horizontally.
    alignItems: 'center',

    // Center the Ionicons glyph vertically.
    justifyContent: 'center',

    // 1px circular border around the button.
    borderWidth: 1,

    // Subtle downward shadow under each circular button.
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 4,
    elevation: 2,
  },

  // Visual press feedback applied to a drawer button while the user's finger is down.
  actionBtnPressed: {
    // Dim button to 82% opacity while pressed.
    opacity: 0.82,

    // Subtle 4% scale-down tactile press effect.
    transform: [{ scale: 0.96 }],
  },

  // Visual disabled state applied to all drawer buttons during the 320ms post-action lock window.
  actionBtnDisabled: {
    // Dim disabled buttons to 55% opacity so the user sees actions are temporarily locked.
    opacity: 0.55,
  },
});
