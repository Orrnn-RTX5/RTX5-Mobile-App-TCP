import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';

import {
  computeReplaySolidDockHeight,
  REPLAY_INLINE_TRADE_ROW_HEIGHT,
  REPLAY_TOOLBAR_DOCK_HEIGHT,
  REPLAY_TRADING_HANDLE_HEIGHT,
  resolveReplayBottomInsetOffset,
} from '../dockLayout';
import { getReplayPalette, REPLAY_DARK_PALETTE, REPLAY_LIGHT_PALETTE } from '../replayTheme';

test('resolveReplayBottomInsetOffset returns 0 in standard (menubar-visible) mode to prevent double-counted gap', () => {
  assert.equal(resolveReplayBottomInsetOffset({ isChartExpanded: false, safeAreaBottom: 34 }), 0);
  assert.equal(resolveReplayBottomInsetOffset({ isChartExpanded: false, safeAreaBottom: 84 }), 0);
  assert.equal(resolveReplayBottomInsetOffset({ isChartExpanded: false, safeAreaBottom: 0 }), 0);
});

test('resolveReplayBottomInsetOffset preserves positive safeAreaBottom in fullscreen mode only', () => {
  assert.equal(resolveReplayBottomInsetOffset({ isChartExpanded: true, safeAreaBottom: 34 }), 34);
  assert.equal(resolveReplayBottomInsetOffset({ isChartExpanded: true, safeAreaBottom: 24 }), 24);
  assert.equal(resolveReplayBottomInsetOffset({ isChartExpanded: true, safeAreaBottom: 0 }), 0);
  assert.equal(resolveReplayBottomInsetOffset({ isChartExpanded: true, safeAreaBottom: -5 }), 0);
  assert.equal(resolveReplayBottomInsetOffset({ isChartExpanded: true, safeAreaBottom: Number.NaN }), 0);
});

test('computeReplaySolidDockHeight matches exact toolbar, trading handle, and fullscreen safe inset geometry', () => {
  assert.equal(
    computeReplaySolidDockHeight({ toolbarCollapsed: false, tradingEnabled: true, bottomInsetOffset: 0 }),
    REPLAY_TOOLBAR_DOCK_HEIGHT + REPLAY_TRADING_HANDLE_HEIGHT,
  );
  assert.equal(
    computeReplaySolidDockHeight({ toolbarCollapsed: true, tradingEnabled: true, bottomInsetOffset: 0 }),
    REPLAY_TRADING_HANDLE_HEIGHT,
  );
  assert.equal(
    computeReplaySolidDockHeight({ toolbarCollapsed: false, tradingEnabled: false, bottomInsetOffset: 0 }),
    REPLAY_TOOLBAR_DOCK_HEIGHT,
  );
  assert.equal(
    computeReplaySolidDockHeight({ toolbarCollapsed: false, tradingEnabled: true, bottomInsetOffset: 34 }),
    REPLAY_TOOLBAR_DOCK_HEIGHT + REPLAY_TRADING_HANDLE_HEIGHT + 34,
  );
});

test('ChartScreen docks ChartBarReplayHost flush above bottom menubar without double-counting chartBottomTabBarHeight', () => {
  const chartSource = readFileSync(
    resolve(process.cwd(), 'src/features/chart/ChartScreen.native.tsx'),
    'utf8',
  );
  const hostIdx = chartSource.indexOf('<ChartBarReplayHost');
  assert.ok(hostIdx >= 0, 'ChartBarReplayHost mount not found in ChartScreen.native.tsx');
  const hostEndIdx = chartSource.indexOf('/>', hostIdx);
  assert.ok(hostEndIdx > hostIdx, 'ChartBarReplayHost closing tag not found');
  const hostSlice = chartSource.slice(hostIdx, hostEndIdx + 2);

  assert.match(hostSlice, /bottomInsetOffset=\{resolveReplayBottomInsetOffset\(\{/);
  assert.doesNotMatch(hostSlice, /chartBottomTabBarHeight/);
  assert.match(chartSource, /<ReplayDockLayoutSpacer/);

  const replayHostSource = readFileSync(
    resolve(process.cwd(), 'src/features/bar-replay/components/ChartBarReplayHost.tsx'),
    'utf8',
  );
  assert.doesNotMatch(
    replayHostSource,
    /style=\{\[styles\.bottomDock,\s*\{\s*paddingBottom:\s*bottomInsetOffset\s*\}\]\}/,
    'bottomDock must not use transparent paddingBottom which leaks chart pixels beneath the dock',
  );
  assert.doesNotMatch(
    replayHostSource,
    /<ReplayQuickTradeOverlay/,
    'ChartBarReplayHost must not duplicate ReplayQuickTradeOverlay inside bottomDock',
  );
  assert.equal(REPLAY_INLINE_TRADE_ROW_HEIGHT, 42);
});

test('Buy/Sell stays pinned in its exact default bottom/top slot with Replay dock stacked above it and exact app colors', () => {
  const chartSource = readFileSync(
    resolve(process.cwd(), 'src/features/chart/ChartScreen.native.tsx'),
    'utf8',
  );
  const quickTradeMounts = chartSource.match(/<ReplayQuickTradeOverlay/g) ?? [];
  assert.equal(
    quickTradeMounts.length,
    2,
    'ChartScreen must mount ReplayQuickTradeOverlay in both Top and Bottom native Buy/Sell slots',
  );
  assert.match(chartSource, /bottomQuickTradeHeight=\{/);

  // Bottom Buy/Sell MUST appear AFTER ReplayDockLayoutSpacer so it stays directly above the bottom menubar,
  // while Replay Toolbar + Paper Trading sheet sit directly ABOVE Buy/Sell.
  const spacerIdx = chartSource.indexOf('<ReplayDockLayoutSpacer');
  const bottomQuickTradeIdx = chartSource.indexOf('placement="bottom"');
  assert.ok(spacerIdx > 0 && bottomQuickTradeIdx > spacerIdx, 'Bottom ReplayQuickTradeOverlay must stay pinned below ReplayDockLayoutSpacer directly above menubar');

  const hostSource = readFileSync(
    resolve(process.cwd(), 'src/features/bar-replay/components/ChartBarReplayHost.tsx'),
    'utf8',
  );
  assert.match(hostSource, /bottom:\s*safeBottomTradeHeight/, 'bottomDock must offset above pinned bottom Buy/Sell bar');

  assert.equal(REPLAY_TOOLBAR_DOCK_HEIGHT, 43);
  assert.equal(REPLAY_TRADING_HANDLE_HEIGHT, 35);
  assert.equal(getReplayPalette(true), REPLAY_DARK_PALETTE);
  assert.equal(getReplayPalette(false), REPLAY_LIGHT_PALETTE);
  assert.equal(REPLAY_DARK_PALETTE.dockBg, '#121212');
  assert.equal(REPLAY_DARK_PALETTE.sheetBg, '#1E1E1E');
  assert.equal(REPLAY_LIGHT_PALETTE.sheetBg, '#FFFFFF');

  const componentFiles = [
    'src/features/bar-replay/components/ChartBarReplayHost.tsx',
    'src/features/bar-replay/components/ReplayQuickTradeOverlay.tsx',
    'src/features/bar-replay/components/ReplayToolbar.tsx',
    'src/features/bar-replay/components/ReplayTradingSheet.tsx',
    'src/features/bar-replay/components/ReplayDatePickerModal.tsx',
    'src/features/bar-replay/components/ReplayExitConfirmModal.tsx',
    'src/features/bar-replay/components/ReplayResumeModal.tsx',
    'src/features/bar-replay/components/ReplaySessionSummaryModal.tsx',
    'src/features/bar-replay/components/ReplayTradeOverlays.tsx',
    'src/features/bar-replay/components/ReplayStatusBadge.tsx',
  ];

  for (const rel of componentFiles) {
    const src = readFileSync(resolve(process.cwd(), rel), 'utf8');
    assert.doesNotMatch(
      src,
      /#181C26|#141822|#1D2332|#1F2535/i,
      `${rel} must use unified app theme palette instead of legacy navy-slate hexes`,
    );
  assert.doesNotMatch(
    src,
    /fontWeight:\s*'800'/,
    `${rel} must use clean typography.ts weights instead of heavy 800 bold`,
  );
  }
});

test('Bar Replay is completely hidden and blocked when the user is not logged in', () => {
  const chartSource = readFileSync(
    resolve(process.cwd(), 'src/features/chart/ChartScreen.native.tsx'),
    'utf8',
  );
  const bridgeSource = readFileSync(
    resolve(process.cwd(), 'src/features/bar-replay/useChartScreenReplayBridge.ts'),
    'utf8',
  );

  assert.match(chartSource, /const isBarReplayAllowed = isBarReplayEnabled\(\) && isLoggedIn;/);
  assert.match(chartSource, /const COMPACT_HEADER_TOOLBAR_SLOT_COUNT = isBarReplayAllowed \? 8 : 7;/);
  assert.match(chartSource, /isAuthenticated:\s*isLoggedIn,/);
  // Ensure no bare `isBarReplayEnabled()` bypass remains in JSX/menus of ChartScreen.native.tsx
  const bareMatches = chartSource.match(/isBarReplayEnabled\(\)/g) ?? [];
  assert.equal(
    bareMatches.length,
    1,
    'ChartScreen.native.tsx should only call isBarReplayEnabled() inside isBarReplayAllowed = isBarReplayEnabled() && isLoggedIn',
  );

  assert.match(bridgeSource, /if \(!isBarReplayEnabled\(\) \|\| !isAuthenticatedRef\.current\) return;/);
  assert.match(bridgeSource, /if \(isAuthenticated\) return;[\s\S]*teardownForSessionChange\(\);/);
});
