// =============================================================================
// FILE: chartTimeframePickerController.test.ts
//
// Tests for chartTimeframePickerController.ts, which shows and hides the timeframe picker (the
// list of M1, M5, H1, D1...). Each screen that has a picker (the Chart screen, Schema & Colors)
// creates its own controller. The controller first changes the native view directly (an "applier"
// function), then tells React. This way the picker appears without waiting for a React redraw. How
// it checks: it runs real controllers, records each applier call and each published change, and
// compares the order.
// =============================================================================

// Test tools and the controller factory under test.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createChartTimeframePickerController } from './chartTimeframePickerController';

// Two controllers (Chart and Schema & Colors). Showing and hiding one must never show the other.
// Each applier is called once at registration with "hidden".
test('route-local timeframe picker controllers do not reveal each other', () => {
  const chartController = createChartTimeframePickerController();
  const schemaController = createChartTimeframePickerController();
  const chartApplied: boolean[] = [];
  const schemaApplied: boolean[] = [];

  chartController.registerApplier((visible) => chartApplied.push(visible));
  schemaController.registerApplier((visible) => schemaApplied.push(visible));

  // Showing the Schema & Colors picker: only its own applier gets "visible".
  schemaController.show();

  assert.equal(schemaController.getSnapshot().visible, true);
  assert.equal(chartController.getSnapshot().visible, false);
  assert.deepEqual(schemaApplied, [false, true]);
  assert.deepEqual(chartApplied, [false]);

  // Hiding it: only its own applier gets "hidden" again.
  schemaController.hide();

  assert.equal(schemaController.getSnapshot().visible, false);
  assert.equal(chartController.getSnapshot().visible, false);
  assert.deepEqual(schemaApplied, [false, true, false]);
  assert.deepEqual(chartApplied, [false]);
});

// On show, the native view is made visible first (while the state still says hidden), and only
// then the new state is published to React.
test('timeframe picker applies native visibility before publishing React state', () => {
  const controller = createChartTimeframePickerController();
  const events: string[] = [];

  controller.registerApplier((visible) => {
    events.push(`apply:${visible}:${controller.getSnapshot().visible}`);
  });

  controller.subscribe(() => {
    events.push(`publish:${controller.getSnapshot().visible}`);
  });

  controller.show();

  assert.deepEqual(events, [
    'apply:false:false',
    'apply:true:false',
    'publish:true',
  ]);
});

// Verifies ChartTimeframePickerSheet animates open/close smoothly on the native UI thread
// without Reanimated worklets or <Modal>, flips pointerEvents at 0ms, snaps on suspend,
// and cleans up animations on unmount.
test('ChartTimeframePickerSheet uses smooth native-driver fade and scale transitions with immediate touch sync and suspend snap', async () => {
  const { readFileSync } = await import('node:fs');
  const { resolve } = await import('node:path');
  const source = readFileSync(
    resolve(process.cwd(), 'src/features/chart/components/ChartTimeframePickerSheet.tsx'),
    'utf8',
  );

  assert.match(source, /Animated\.parallel\(\[/);
  assert.match(source, /duration:\s*TIMEFRAME_PICKER_OPEN_BACKDROP_DURATION_MS/);
  assert.match(source, /duration:\s*TIMEFRAME_PICKER_OPEN_CARD_DURATION_MS/);
  assert.match(source, /duration:\s*TIMEFRAME_PICKER_CLOSE_DURATION_MS/);
  assert.match(source, /useNativeDriver:\s*true/);
  assert.match(source, /Easing\.out\(Easing\.cubic\)/);
  assert.match(source, /Easing\.in\(Easing\.quad\)/);
  assert.match(source, /outputRange:\s*\[TIMEFRAME_PICKER_CARD_HIDDEN_SCALE,\s*1\]/);
  assert.match(source, /outputRange:\s*\[TIMEFRAME_PICKER_CARD_HIDDEN_TRANSLATE_Y,\s*0\]/);
  assert.match(source, /hostRef\.current\?\.setNativeProps\(\{\s*pointerEvents:\s*isVisible \? 'auto' : 'none',?\s*\}\)/);
  assert.match(source, /if \(phase === 'suspend'\)[\s\S]*applyVisibility\(false,\s*true\)/);
  assert.match(source, /useEffect\(\(\) => \(\) => \{\s*activeAnimationRef\.current\?\.stop\(\);/);
  assert.doesNotMatch(source, /react-native-reanimated|<Modal/);
});
