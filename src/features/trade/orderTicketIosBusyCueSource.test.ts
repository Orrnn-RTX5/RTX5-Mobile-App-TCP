import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

test('iOS Order Ticket market buttons render a zero-layout-shift per-side busy cue without hiding Sell/Buy labels', () => {
  const iosOrder = readFileSync(
    resolve(process.cwd(), 'src/features/trade/OrderTicketIosLayout.tsx'),
    'utf8',
  );

  // Per-side busy predicates remain wired to each matching button.
  assert.match(iosOrder, /const sellBusy = props\.isSideBusy\(TRADE_SIDE\.sell\);/);
  assert.match(iosOrder, /const buyBusy = props\.isSideBusy\(TRADE_SIDE\.buy\);/);

  // Both buttons keep static Sell/Buy text and disabled tied only to sellDisabled/buyDisabled (repeat taps preserved).
  assert.match(
    iosOrder,
    /testID="order-ticket-sell-market-button"[\s\S]*?sellBusy && styles\.actionButtonBusy[\s\S]*?<Text style=\{styles\.actionText\}>\{t\('Sell'\)\}<\/Text>[\s\S]*?sellBusy \? \([\s\S]*?testID="order-ticket-sell-busy-indicator"/,
  );
  assert.match(
    iosOrder,
    /testID="order-ticket-buy-market-button"[\s\S]*?buyBusy && styles\.actionButtonBusy[\s\S]*?<Text style=\{styles\.actionText\}>\{t\('Buy'\)\}<\/Text>[\s\S]*?buyBusy \? \([\s\S]*?testID="order-ticket-buy-busy-indicator"/,
  );

  // Busy spinner is absolutely positioned so button layout height and label centering never shift.
  assert.match(iosOrder, /actionBusySpinner:\s*\{\s*position:\s*'absolute',/);
});
