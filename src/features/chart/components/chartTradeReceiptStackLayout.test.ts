// =============================================================================
// FILE: chartTradeReceiptStackLayout.test.ts
//
// Tests how the stack of trade receipt rows is laid out on the chart. Each Buy or Sell tap adds a
// small receipt row (a popup showing the trade's state). The rows sit in a list that floats over
// the chart, scrolls when there is not enough room, and jumps to the newest row when one is added.
//
// How it checks: it compiles the receipt stack component and runs it with a tiny home-made React
// (hooks stored in slots, layout effects run after each draw) and fake native parts. The list's
// scroll function is replaced with a counter. Tests then add, confirm and close rows through the
// real controller, fire size events by hand, and check list props, row sizes and scroll calls.
// =============================================================================

// Test tools, the sandbox runner, the TypeScript compiler, and the real receipt controller.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import ts from 'typescript';
import * as receiptController from './chartTradeReceiptStackController';

// One drawn element of the fake React tree, and the receipt stack component compiled to plain
// JavaScript.
type Element = { type: any; props: any; children: any[] };

const source = ts.transpileModule(readFileSync(
  'src/features/chart/components/ChartTradeReceiptStack.tsx', 'utf8',
), { compilerOptions: {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS,
  jsx: ts.JsxEmit.React, esModuleInterop: true,
} }).outputText;

// Builds a test setup: a real controller, the component loaded with a fake React, a draw function,
// a function to add a pending trade, and a counter of scroll-to-end calls.
function harness() {
  const controller = receiptController.createChartTradeReceiptStackController();
  const hooks: any[] = [];
  let cursor = 0;
  let effects: Array<() => void> = [];
  let scrolls = 0;

  // A tiny React: memo does nothing, elements are plain objects, memo and callback hooks just
  // return their value, state and refs live in slots, layout effects are collected, and the store
  // hook reads the controller's current list.
  const react = {
    memo: (component: any) => component,
    createElement: (type: any, props: any, ...children: any[]): Element => ({ type, props, children }),
    useMemo: (factory: () => any) => factory(),
    useCallback: (callback: any) => callback,
    useRef: (initial: any) => {
      const index = cursor++;
      hooks[index] ??= { current: initial };
      return hooks[index];
    },
    useState: (initial: any) => {
      const index = cursor++;
      if (!(index in hooks)) hooks[index] = initial;

      return [hooks[index], (next: any) => {
        hooks[index] = typeof next === 'function' ? next(hooks[index]) : next;
      }];
    },
    useLayoutEffect: (effect: () => void) => { effects.push(effect); },
    useSyncExternalStore: (_subscribe: unknown, getSnapshot: () => unknown) => getSnapshot(),
  };

  // Fake native parts: simple names for views, an Android platform, a plain style maker and a 400
  // x 800 screen.
  const native = {
    View: 'View', Text: 'Text', ActivityIndicator: 'ActivityIndicator', FlatList: 'FlatList',
    Platform: { OS: 'android' },
    StyleSheet: { create: (value: any) => value, hairlineWidth: 0.5 },
    useWindowDimensions: () => ({ width: 400, height: 800 }),
  };

  // Run the compiled component. Its imports are answered with the fakes above and the real
  // controller. Any other import fails the test.
  const module = { exports: {} as any };
  runInNewContext(source, {
    exports: module.exports, module,
    require: (name: string) => {
      if (name === 'react') return react;
      if (name === 'react-native') return native;
      if (name.endsWith('/FastPressable')) return { FastPressable: 'Pressable' };
      if (name === './chartTradeReceiptStackController') return receiptController;
      if (name.endsWith('/typography')) {
        return {
          FONT_SIZE: { xs: 11, sm: 12 },
          FONT_WEIGHT: { regular: '400', medium: '500', semibold: '600', bold: '700' },
        };
      }
      throw new Error(`Unexpected import ${name}`);
    },
  });

  // Draws the stack, finds its list, gives the list a fake scroll function that counts calls (and
  // must not animate), then runs the layout effects.
  const render = (overrides: { isDark?: boolean } = {}) => {
    cursor = 0;
    effects = [];
    const host = module.exports.ChartTradeReceiptStack({
      controller,
      isDark: overrides.isDark ?? true,
      buyColor: 'blue',
      sellColor: 'red',
      pendingLabel: 'sent',
    }) as Element | null;

    const list = host?.children.find(child => child?.type === 'FlatList') as Element | undefined;
    if (list) list.props.ref.current = { scrollToEnd: (options: { animated: boolean }) => {
      assert.equal(options.animated, false);
      scrolls++;
    } };

    effects.forEach(effect => effect());

    return { host, list };
  };

  // Adds one pending 0.01 lot Bitcoin (BTCUSD) trade; odd ids buy, even ids sell.
  const submit = (queueId: number) => controller.applyEvent({
    queueId, status: 'pending', side: queueId % 2 ? 'buy' : 'sell', symbol: 'BTCUSD', volume: 0.01,
  });

  return { controller, render, submit, scrolls: () => scrolls };
}

// Merges a style or a nested list of styles into one plain object.
function flattenStyle(style: any): any {
  return Object.assign({}, ...[style].flat(Infinity).filter(Boolean));
}

// Rule: with 100 rows, the stack floats over the chart (it never pushes the Buy/Sell buttons), and
// the list knows the exact place and height of each row. Each row starts right below the previous
// one. The list only draws the rows on screen, so wrong sizes would make rows overlap or jump.
test('receipt cells have distinct top-to-bottom bounds matching virtualized offsets', () => {
  const h = harness();
  try {
    for (let queueId = 1; queueId <= 100; queueId++) h.submit(queueId);
    const { host, list } = h.render();
    assert.ok(host && list);

    // The stack floats, the list has no gap setting (spacing comes from a separator), and it holds
    // 100 rows.
    assert.equal(flattenStyle(host.props.style).position, 'absolute', 'popup rows cannot push the Buy/Sell buttons');
    assert.equal(flattenStyle(list.props.contentContainerStyle).gap, undefined,
      'spacing belongs to each measured cell, not gaps between virtualized spacer views');
    assert.equal(list.props.data.length, 100);

    // The space between rows has a real height.
    const separator = list.props.ItemSeparatorComponent();
    const separatorHeight = flattenStyle(separator.props.style).height;
    assert.ok(separatorHeight > 0);

    // Walk every row: draw it, read its height, and check that the list's own size table says the
    // same start and height. All rows except the last include the separator height.
    let nextTop = 0;
    for (let index = 0; index < list.props.data.length; index++) {
      const item: receiptController.ChartTradeQueueEvent = list.props.data[index];
      assert.equal(item.queueId, index + 1);
      const rowComponent = list.props.renderItem({ item, index });
      const row = rowComponent.type(rowComponent.props);
      const rowStyle = flattenStyle(row.props.style({ pressed: false }));
      assert.equal(rowStyle.position, undefined);
      assert.equal(rowStyle.flexShrink, 0);
      const frame: { offset: number; length: number } = list.props.getItemLayout(list.props.data, index);
      assert.equal(frame.offset, nextTop, `row ${index} must start below the preceding row`);
      const cellHeight: number = rowStyle.height + (index < list.props.data.length - 1 ? separatorHeight : 0);
      assert.equal(frame.length, cellHeight);
      nextTop += cellHeight;
    }
  } finally { h.controller.dispose(); }
});

// Rule: when the area is too small for all rows, the list gets that height and turns on scrolling
// with a scroll bar. When rows are closed and they fit again, scrolling turns off.
test('a constrained popup area enables scrolling before rows become inaccessible', () => {
  const h = harness();
  try {
    h.submit(1); h.submit(2); h.submit(3);
    const initial = h.render();

    // Tell the stack it has only 65 pixels of height for three rows.
    initial.host!.props.onLayout({ nativeEvent: { layout: { height: 65 } } });
    const { list } = h.render();
    assert.ok(list);
    assert.equal(list.props.style.height, 65);
    assert.equal(list.props.scrollEnabled, true);
    assert.equal(list.props.showsVerticalScrollIndicator, true);

    // Close two rows: one row fits, so the list is one row high and does not scroll.
    h.controller.dismiss(2); h.controller.dismiss(3);
    const remaining = h.render().list!;
    assert.equal(remaining.props.style.height, 32);
    assert.equal(remaining.props.scrollEnabled, false);
  } finally { h.controller.dispose(); }
});

// Rule: with no rows, nothing is drawn. A status change (pending to confirmed) does not move or
// scroll the rows. A new row scrolls the list to the end once its size is known. Closing another
// row does not jump the reader to the end.
test('new popups follow the latest row after layout; status changes never reorder or scroll them', () => {
  const h = harness();
  try {
    assert.equal(h.render().host, null);
    h.submit(1); h.submit(2);

    // Two rows, then confirm the second one: same order, no scroll.
    let list = h.render().list!;
    list.props.onContentSizeChange(230, 66);
    const beforeConfirmation = h.scrolls();
    const originalOrder = list.props.data.map((item: any) => item.queueId);
    const second = h.controller.getSnapshot()[1];
    h.controller.applyEvent({ ...second, status: 'confirmed' });
    list = h.render().list!;
    list.props.onContentSizeChange(230, 66);
    assert.deepEqual(list.props.data.map((item: any) => item.queueId), originalOrder);
    assert.equal(h.scrolls(), beforeConfirmation);

    // A third row: when the list reports its bigger size, it scrolls to the end.
    h.submit(3);
    list = h.render().list!;
    const beforeLayout = h.scrolls();
    list.props.onContentSizeChange(230, 100);
    assert.ok(h.scrolls() > beforeLayout, 'new rows must remain visible once native content size is updated');
    assert.deepEqual(list.props.data.map((item: any) => item.queueId), [1, 2, 3]);

    // Close row 2: no scroll.
    const beforeDismiss = h.scrolls();
    h.controller.dismiss(2);
    list = h.render().list!;
    list.props.onContentSizeChange(230, 66);
    assert.equal(h.scrolls(), beforeDismiss, 'dismissing another row must not force the reader to the end');
  } finally { h.controller.dispose(); }
});

// Rule: when one row expires and a new one is added at the same time, the list size does not
// change. That must not leave a waiting scroll that fires later on a close. An old size event must
// also not use up the scroll for a new row; only the real bigger size scrolls.
test('equal-height row replacement cannot leave a scroll queued for a later dismissal', () => {
  const h = harness();
  try {
    h.submit(1); h.submit(2);
    h.render().list!.props.onContentSizeChange(230, 66);

    // Native content size does not change when expiry and a new tap are batched.
    h.controller.dismiss(1); h.submit(3);
    h.render();
    const afterReplacement = h.scrolls();

    // Close a row and shrink: no scroll from the earlier replacement.
    h.controller.dismiss(2);
    h.render().list!.props.onContentSizeChange(230, 32);
    assert.equal(h.scrolls(), afterReplacement);

    // Add a row. An old size event does nothing; the real bigger size scrolls once.
    h.submit(4);
    const list = h.render().list!;
    const beforeLayout = h.scrolls();
    list.props.onContentSizeChange(230, 32);
    assert.equal(h.scrolls(), beforeLayout, 'a stale content-size event cannot consume the new-row scroll');
    list.props.onContentSizeChange(230, 66);
    assert.equal(h.scrolls(), beforeLayout + 1);
  } finally { h.controller.dispose(); }
});

// Rule: when many rows are added fast (up to 40 here), the list is told to draw all of them at
// once with no delay between batches, so every new popup shows right after its tap.
test('rapid 20-tap bursts expand initialNumToRender and maxToRenderPerBatch synchronously with zero batching delay', () => {
  const h = harness();
  try {
    for (let queueId = 1; queueId <= 40; queueId++) {
      h.submit(queueId);
      const { list } = h.render();
      assert.ok(list);
      assert.ok(list.props.initialNumToRender >= queueId, 'every appended popup must be within initialNumToRender');
      assert.ok(list.props.maxToRenderPerBatch >= queueId, 'every appended popup must render in the same batch');
      assert.equal(list.props.updateCellsBatchingPeriod, 0);
    }
  } finally { h.controller.dispose(); }
});

// Rule: confirmed trades always mark "done" in blue (buyColor) and failed trades mark
// "order failed" in red inside a non-clipping status slot while preserving exact 32pt card height.
test('confirmed receipts render done in blue and failed receipts render order failed in red without clipping', () => {
  const h = harness();
  try {
    h.controller.applyEvent({ queueId: 1, status: 'confirmed', side: 'buy', symbol: 'XAUUSD', volume: 0.01 });
    h.controller.applyEvent({ queueId: 2, status: 'confirmed', side: 'sell', symbol: 'XAUUSD', volume: 0.01 });
    h.controller.applyEvent({ queueId: 3, status: 'failed', side: 'buy', symbol: 'XAUUSD', volume: 0.01 });
    h.controller.applyEvent({ queueId: 4, status: 'failed', side: 'sell', symbol: 'XAUUSD', volume: 0.01 });

    const inspectRow = (isDark: boolean, index: number) => {
      const { list } = h.render({ isDark });
      assert.ok(list);
      const item = list.props.data[index];
      const rowComponent = list.props.renderItem({ item, index });
      const row = rowComponent.type(rowComponent.props) as Element;
      const rowStyle = flattenStyle(row.props.style({ pressed: false }));
      const statusSlot = row.children.at(-1) as Element;
      const statusSlotStyle = flattenStyle(statusSlot.props.style);
      const statusText = statusSlot.children[0] as Element;
      const statusTextStyle = flattenStyle(statusText.props.style);
      return {
        label: statusText.children.join(''),
        color: statusTextStyle.color,
        rowHeight: rowStyle.height,
        borderColor: rowStyle.borderColor,
        statusSlotStyle,
        accessibilityLabel: row.props.accessibilityLabel as string,
      };
    };

    // Confirmed buy and sell rows both display "done" in blue.
    for (const index of [0, 1]) {
      const darkRow = inspectRow(true, index);
      assert.equal(darkRow.label, 'done');
      assert.equal(darkRow.color, 'blue');
      assert.equal(darkRow.rowHeight, 32);
    }

    // Failed buy and sell rows display "order failed" in red without a fixed narrow width clipping it.
    for (const index of [2, 3]) {
      const darkRow = inspectRow(true, index);
      assert.equal(darkRow.label, 'order failed');
      assert.equal(darkRow.color, '#EF4444');
      assert.equal(darkRow.borderColor, 'rgba(239,68,68,0.45)');
      assert.equal(darkRow.rowHeight, 32);
      assert.equal(darkRow.statusSlotStyle.width, undefined);
      assert.equal(darkRow.statusSlotStyle.minWidth, 48);
      assert.equal(darkRow.statusSlotStyle.flexShrink, 0);
      assert.match(darkRow.accessibilityLabel, /order failed$/);

      const lightRow = inspectRow(false, index);
      assert.equal(lightRow.label, 'order failed');
      assert.equal(lightRow.color, '#DC2626');
      assert.equal(lightRow.borderColor, 'rgba(220,38,38,0.35)');
    }
  } finally { h.controller.dispose(); }
});

// Rule: a failed row with a known server reason shows that concise reason
// (not only generic "order failed"), carries the repeat count, and exposes
// the full server detail to accessibility.
test('failed receipts show the concise server reason with count and full detail for accessibility', () => {
  const h = harness();
  try {
    const detail = 'Market is closed for XAUUSD; next opening at Mon 09:00';
    h.controller.applyEvent({
      queueId: 1, status: 'pending', side: 'buy', symbol: 'XAUUSD', volume: 0.01,
    });
    h.controller.applyEvent({
      queueId: 1, status: 'failed', side: 'buy', symbol: 'XAUUSD', volume: 0.01,
      failureReason: 'Market closed',
      feedback: { visible: true, type: 'error', title: 'Market Closed', message: detail, detail, code: 'MARKET_CLOSED' },
    });
    // Two more identical failures coalesce into the same row.
    for (const queueId of [2, 3]) {
      h.controller.applyEvent({
        queueId, status: 'pending', side: 'buy', symbol: 'XAUUSD', volume: 0.01,
      });
      h.controller.applyEvent({
        queueId, status: 'failed', side: 'buy', symbol: 'XAUUSD', volume: 0.01,
        failureReason: 'Market closed',
        feedback: { visible: true, type: 'error', title: 'Market Closed', message: detail, detail, code: 'MARKET_CLOSED' },
      });
    }

    const { list } = h.render();
    assert.ok(list);
    assert.equal(list.props.data.length, 1, 'identical failures must not stack');
    const item = list.props.data[0];
    const rowComponent = list.props.renderItem({ item, index: 0 });
    const row = rowComponent.type(rowComponent.props) as Element;
    const statusSlot = row.children.at(-1) as Element;
    const statusText = statusSlot.children[0] as Element;
    assert.equal(statusText.children.join(''), 'Market closed ×3');
    assert.match(row.props.accessibilityLabel as string, /Market closed ×3/);
    assert.match(row.props.accessibilityLabel as string, /next opening at Mon 09:00/);
  } finally { h.controller.dispose(); }
});
