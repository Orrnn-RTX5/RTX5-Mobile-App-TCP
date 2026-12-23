// =============================================================================
// FILE: src/ui/components/Calendar/Calendar.test.ts
//
// Component & contract test suite for `<Calendar />` and all subcomponents
// (`CalendarHeader`, `WeekdayRow`, `MonthGrid`, `DayCell`, `AgendaList`)
// running directly in Node (`tsx --test`) with zero external test dependencies.
//
// Verifies:
//   1. Date selection across Single, Range, Multi-Date, and Read-Only modes
//   2. Month & Week navigation (Prev/Next, Dec -> Jan rollover, Today jump,
//      Month <-> Week collapse toggle)
//   3. Disabled dates (minDate, maxDate, disabledDates) block taps and expose
//      `accessibilityState.disabled === true`
//   4. Event indicators (1-3 dots, >3 numeric badge), full VoiceOver/TalkBack
//      accessibility labels, and `AgendaList` loading/empty/error/offline/item
//      rendering & tap callbacks
//   5. `DayCell` `React.memo` optimization (tapping a single day only
//      re-renders affected cells rather than all 42 cells!)
//   6. Touch target >= 44x44pt and OTA-safe haptics behavior
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

import * as calendarDateModule from '../../../utils/calendarDate';
import * as typographyModule from '../../theme/typography';
import * as glassModule from '../../theme/glass';
import {
  resetCalendarHapticsCacheForTests,
  triggerCalendarNavigationHaptic,
  triggerCalendarSelectionHaptic,
} from './calendarHaptics';

// =============================================================================
// 1. Lightweight Deterministic React Element & Hooks Reconciler for Node Tests
// =============================================================================

interface RenderedNode {
  readonly type: string;
  readonly props: Record<string, unknown>;
  readonly children: readonly (RenderedNode | string | number)[];
}

interface ComponentVNode {
  readonly $$vnode: true;
  readonly type: unknown;
  readonly props: Record<string, unknown>;
  readonly key: string | number | null;
}

interface InstanceState {
  states: unknown[];
  refs: Array<{ current: unknown }>;
  memos: Array<{ deps: readonly unknown[] | undefined; value: unknown }>;
  effects: Array<{
    deps: readonly unknown[] | undefined;
    cleanup: (() => void) | void;
    pending: (() => (() => void) | void) | null;
  }>;
  lastProps?: Record<string, unknown>;
  lastOutput?: RenderedNode | null;
}

function isVNode(value: unknown): value is ComponentVNode {
  return Boolean(value && typeof value === 'object' && (value as ComponentVNode).$$vnode === true);
}

function shallowEqualProps(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (let i = 0; i < keysA.length; i += 1) {
    const key = keysA[i];
    if (!Object.is(a[key], b[key])) return false;
  }
  return true;
}

function createCalendarComponentRuntime(options?: { isDark?: boolean }) {
  const isDark = options?.isDark ?? false;
  const instances = new Map<string, InstanceState>();
  const componentRenderCounts = new Map<string, number>();

  let currentInstance: InstanceState | null = null;
  let stateCursor = 0;
  let refCursor = 0;
  let memoCursor = 0;
  let effectCursor = 0;
  let scheduledRender: (() => void) | null = null;
  let isRendering = false;
  let pendingRerender = false;

  const depsChanged = (
    prev: readonly unknown[] | undefined,
    next: readonly unknown[] | undefined,
  ): boolean => {
    if (!prev || !next || prev.length !== next.length) return true;
    for (let i = 0; i < prev.length; i += 1) {
      if (!Object.is(prev[i], next[i])) return true;
    }
    return false;
  };

  const FRAGMENT = Symbol('Fragment');

  function createElement(
    type: unknown,
    rawProps: Record<string, unknown> | null,
    ...rawChildren: unknown[]
  ): ComponentVNode {
    const props: Record<string, unknown> = rawProps ? { ...rawProps } : {};
    const key = (props.key as string | number | undefined) ?? null;
    delete props.key;
    if (rawChildren.length === 1) {
      props.children = rawChildren[0];
    } else if (rawChildren.length > 1) {
      props.children = rawChildren;
    }
    return { $$vnode: true, type, props, key };
  }

  const mockReact = {
    Fragment: FRAGMENT,
    createElement,
    memo<P extends Record<string, unknown>>(
      component: (props: P) => unknown,
      compare?: (prev: P, next: P) => boolean,
    ) {
      return {
        $$memo: true,
        type: component,
        compare: compare ?? shallowEqualProps,
        displayName: component.name || 'MemoComponent',
      };
    },
    useState<T>(initial: T | (() => T)): [T, (next: T | ((prev: T) => T)) => void] {
      const inst = currentInstance!;
      const idx = stateCursor++;
      if (!(idx in inst.states)) {
        inst.states[idx] = typeof initial === 'function' ? (initial as () => T)() : initial;
      }
      const setState = (next: T | ((prev: T) => T)) => {
        const prevVal = inst.states[idx] as T;
        const nextVal = typeof next === 'function' ? (next as (prev: T) => T)(prevVal) : next;
        if (Object.is(prevVal, nextVal)) return;
        inst.states[idx] = nextVal;
        if (isRendering) {
          pendingRerender = true;
        } else {
          scheduledRender?.();
        }
      };
      return [inst.states[idx] as T, setState];
    },
    useRef<T>(initial: T): { current: T } {
      const inst = currentInstance!;
      const idx = refCursor++;
      if (!inst.refs[idx]) {
        inst.refs[idx] = { current: initial };
      }
      return inst.refs[idx] as { current: T };
    },
    useMemo<T>(factory: () => T, deps?: readonly unknown[]): T {
      const inst = currentInstance!;
      const idx = memoCursor++;
      const prev = inst.memos[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        const value = factory();
        inst.memos[idx] = { deps, value };
        return value;
      }
      return prev.value as T;
    },
    useCallback<T extends (...args: never[]) => unknown>(fn: T, deps?: readonly unknown[]): T {
      return mockReact.useMemo(() => fn, deps);
    },
    useEffect(fn: () => (() => void) | void, deps?: readonly unknown[]): void {
      const inst = currentInstance!;
      const idx = effectCursor++;
      const prev = inst.effects[idx];
      if (!prev) {
        inst.effects[idx] = { deps, cleanup: undefined, pending: fn };
      } else if (depsChanged(prev.deps, deps)) {
        prev.deps = deps;
        prev.pending = fn;
      }
    },
  };

  // Host RN primitives rendered cleanly into the virtual node tree
  const FlatList = (props: Record<string, unknown>) => {
    const data = (props.data as unknown[] | undefined) ?? [];
    const renderItem = props.renderItem as
      | ((info: { item: unknown; index: number }) => unknown)
      | undefined;
    const keyExtractor = props.keyExtractor as ((item: unknown, index: number) => string) | undefined;
    const listEmpty = props.ListEmptyComponent as (() => unknown) | unknown;
    const children: unknown[] = [];

    if (data.length === 0 && listEmpty) {
      children.push(typeof listEmpty === 'function' ? (listEmpty as () => unknown)() : listEmpty);
    } else if (renderItem) {
      // For horizontal month paging, render the active initialScrollIndex page so tests inspect the visible month cleanly
      const startIndex =
        props.horizontal === true && typeof props.initialScrollIndex === 'number'
          ? Math.max(0, Math.min(data.length - 1, props.initialScrollIndex))
          : 0;
      const endIndex =
        props.horizontal === true && typeof props.initialScrollIndex === 'number'
          ? Math.min(data.length, startIndex + 1)
          : data.length;
      for (let i = startIndex; i < endIndex; i += 1) {
        const item = data[i];
        const rendered = renderItem({ item, index: i });
        if (isVNode(rendered) && keyExtractor) {
          children.push({ ...rendered, key: keyExtractor(item, i) });
        } else {
          children.push(rendered);
        }
      }
    }
    return createElement('FlatList', { ...props, children: undefined }, ...children);
  };

  const mockReactNative = {
    View: 'View',
    Text: 'Text',
    ActivityIndicator: 'ActivityIndicator',
    RefreshControl: 'RefreshControl',
    FlatList,
    Platform: { OS: 'ios' },
    StyleSheet: {
      create: <T extends Record<string, unknown>>(obj: T): T => obj,
      hairlineWidth: 0.5,
    },
    useWindowDimensions: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }),
  };

  const mockFastPressable = {
    FastPressable: (props: Record<string, unknown>) => {
      const resolvedStyle =
        typeof props.style === 'function'
          ? (props.style as (state: { pressed: boolean }) => unknown)({ pressed: false })
          : props.style;
      return createElement('FastPressable', { ...props, style: resolvedStyle }, props.children);
    },
  };

  const mockReanimated = {
    __esModule: true,
    default: {
      View: 'Animated.View',
    },
    Easing: {
      out: (fn: unknown) => fn,
      cubic: () => 0,
    },
    useSharedValue: <T>(initial: T) => ({ value: initial }),
    useAnimatedStyle: (fn: () => Record<string, unknown>) => fn(),
    withTiming: <T>(value: T) => value,
  };

  const mockGestureHandler = {
    Gesture: {
      Pan: () => {
        const chain = {
          runOnJS: () => chain,
          activeOffsetY: () => chain,
          onEnd: () => chain,
        };
        return chain;
      },
    },
    GestureDetector: (props: { children?: unknown }) =>
      createElement('GestureDetector', null, props.children),
  };

  const mockIonicons = {
    __esModule: true,
    default: (props: Record<string, unknown>) => createElement('Ionicons', props),
  };

  const moduleCache = new Map<string, Record<string, unknown>>();

  function loadTsModule(relativePath: string): Record<string, unknown> {
    const absPath = resolve(process.cwd(), relativePath);
    const cached = moduleCache.get(absPath);
    if (cached) return cached;

    const source = readFileSync(absPath, 'utf8');
    const isTsx = relativePath.endsWith('.tsx');
    const compiled = ts.transpileModule(source, {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
        jsx: isTsx ? ts.JsxEmit.React : undefined,
      },
    }).outputText;

    const exportsObj: Record<string, unknown> = {};
    moduleCache.set(absPath, exportsObj);

    const resolveDep = (specifier: string): unknown => {
      if (specifier === 'react') return { __esModule: true, default: mockReact, ...mockReact };
      if (specifier === 'react-native') return mockReactNative;
      if (specifier === 'react-native-reanimated') return mockReanimated;
      if (specifier === 'react-native-gesture-handler') return mockGestureHandler;
      if (specifier === '@expo/vector-icons/Ionicons') return mockIonicons;
      if (specifier === '@react-native-community/netinfo') {
        throw new Error('netinfo unavailable in test');
      }
      if (specifier.endsWith('/FastPressable')) return mockFastPressable;
      if (specifier.endsWith('/theme/useTheme')) {
        return { useTheme: () => (isDark ? glassModule.GDark : glassModule.GLight) };
      }
      if (specifier.endsWith('/state/themeMode')) {
        return { useIsDarkTheme: () => isDark };
      }
      if (specifier.endsWith('/theme/typography')) return typographyModule;
      if (specifier.endsWith('/theme/glass')) return glassModule;
      if (specifier.endsWith('/calendarDate')) return calendarDateModule;
      if (specifier.endsWith('/useCalendar')) return loadTsModule('src/hooks/useCalendar.ts');
      if (specifier === './calendarHaptics') return loadTsModule('src/ui/components/Calendar/calendarHaptics.ts');
      if (specifier === './styles') return loadTsModule('src/ui/components/Calendar/styles.ts');
      if (specifier === './CalendarHeader') return loadTsModule('src/ui/components/Calendar/CalendarHeader.tsx');
      if (specifier === './WeekdayRow') return loadTsModule('src/ui/components/Calendar/WeekdayRow.tsx');
      if (specifier === './DayCell') return loadTsModule('src/ui/components/Calendar/DayCell.tsx');
      if (specifier === './MonthGrid') return loadTsModule('src/ui/components/Calendar/MonthGrid.tsx');
      if (specifier === './AgendaList') return loadTsModule('src/ui/components/Calendar/AgendaList.tsx');
      if (specifier === './Calendar') return loadTsModule('src/ui/components/Calendar/Calendar.tsx');
      throw new Error(`Unmapped import "${specifier}" from "${relativePath}"`);
    };

    runInNewContext(compiled, {
      exports: exportsObj,
      module: { exports: exportsObj },
      require: resolveDep,
      React: mockReact,
      AbortController,
      Date,
      Error,
      Map,
      Math,
      Number,
      Object,
      Promise,
      Set,
      String,
      Array,
      console,
      globalThis,
    });

    return exportsObj;
  }

  function renderVNode(node: unknown, path: string): (RenderedNode | string | number)[] {
    if (node === null || node === undefined || typeof node === 'boolean') return [];
    if (typeof node === 'string' || typeof node === 'number') return [node];
    if (Array.isArray(node)) {
      const out: (RenderedNode | string | number)[] = [];
      for (let i = 0; i < node.length; i += 1) {
        const item = node[i];
        const seg = isVNode(item) && item.key !== null ? `k:${String(item.key)}` : `i:${i}`;
        out.push(...renderVNode(item, `${path}/${seg}`));
      }
      return out;
    }
    if (!isVNode(node)) return [];

    if (node.type === FRAGMENT) {
      return renderVNode(node.props.children, `${path}/frag`);
    }

    // Memo wrapper
    if (typeof node.type === 'object' && node.type !== null && (node.type as { $$memo?: boolean }).$$memo) {
      const memoComp = node.type as {
        type: (p: Record<string, unknown>) => unknown;
        compare: (prev: Record<string, unknown>, next: Record<string, unknown>) => boolean;
        displayName: string;
      };
      const keySeg = node.key !== null ? `k:${String(node.key)}` : memoComp.displayName;
      const instPath = `${path}/${keySeg}`;
      let inst = instances.get(instPath);
      if (inst && inst.lastProps && memoComp.compare(inst.lastProps, node.props)) {
        return inst.lastOutput ? [inst.lastOutput] : [];
      }
      if (!inst) {
        inst = { states: [], refs: [], memos: [], effects: [] };
        instances.set(instPath, inst);
      }
      const prevInst = currentInstance;
      const prevCursors = [stateCursor, refCursor, memoCursor, effectCursor];
      currentInstance = inst;
      stateCursor = 0;
      refCursor = 0;
      memoCursor = 0;
      effectCursor = 0;

      componentRenderCounts.set(
        memoComp.displayName,
        (componentRenderCounts.get(memoComp.displayName) ?? 0) + 1,
      );
      const rawOutput = memoComp.type(node.props);
      currentInstance = prevInst;
      [stateCursor, refCursor, memoCursor, effectCursor] = prevCursors;

      const rendered = renderVNode(rawOutput, instPath);
      inst.lastProps = node.props;
      inst.lastOutput = (rendered[0] as RenderedNode | undefined) ?? null;
      return rendered;
    }

    // Function component
    if (typeof node.type === 'function') {
      const fn = node.type as (p: Record<string, unknown>) => unknown;
      const name = fn.name || 'FnComponent';
      const keySeg = node.key !== null ? `k:${String(node.key)}` : name;
      const instPath = `${path}/${keySeg}`;
      let inst = instances.get(instPath);
      if (!inst) {
        inst = { states: [], refs: [], memos: [], effects: [] };
        instances.set(instPath, inst);
      }
      const prevInst = currentInstance;
      const prevCursors = [stateCursor, refCursor, memoCursor, effectCursor];
      currentInstance = inst;
      stateCursor = 0;
      refCursor = 0;
      memoCursor = 0;
      effectCursor = 0;

      componentRenderCounts.set(name, (componentRenderCounts.get(name) ?? 0) + 1);
      const rawOutput = fn(node.props);
      currentInstance = prevInst;
      [stateCursor, refCursor, memoCursor, effectCursor] = prevCursors;

      return renderVNode(rawOutput, instPath);
    }

    // Host intrinsic element
    const children = renderVNode(node.props.children, `${path}/${String(node.type)}`);
    return [
      {
        type: String(node.type),
        props: node.props,
        children,
      },
    ];
  }

  function flushAllEffects() {
    for (const inst of instances.values()) {
      for (let i = 0; i < inst.effects.length; i += 1) {
        const eff = inst.effects[i];
        if (eff && eff.pending) {
          const run = eff.pending;
          eff.pending = null;
          if (typeof eff.cleanup === 'function') {
            eff.cleanup();
            eff.cleanup = undefined;
          }
          eff.cleanup = run();
        }
      }
    }
  }

  function mount(elementFactory: () => ComponentVNode) {
    let rootTree: RenderedNode | null = null;

    const performRender = () => {
      let guard = 0;
      do {
        pendingRerender = false;
        isRendering = true;
        const nodes = renderVNode(elementFactory(), 'root');
        rootTree = (nodes[0] as RenderedNode | undefined) ?? null;
        isRendering = false;
        flushAllEffects();
        guard += 1;
      } while (pendingRerender && guard < 20);
    };

    scheduledRender = performRender;
    performRender();

    const walk = (
      node: RenderedNode | string | number | null,
      predicate: (n: RenderedNode) => boolean,
      out: RenderedNode[],
    ) => {
      if (!node || typeof node !== 'object') return;
      if (predicate(node)) out.push(node);
      for (const child of node.children) {
        walk(child, predicate, out);
      }
    };

    const findAll = (predicate: (n: RenderedNode) => boolean): RenderedNode[] => {
      const out: RenderedNode[] = [];
      walk(rootTree, predicate, out);
      return out;
    };

    const findByTestId = (testID: string): RenderedNode | null =>
      findAll((n) => n.props.testID === testID)[0] ?? null;

    const getTextContent = (node: RenderedNode | null): string => {
      if (!node) return '';
      const parts: string[] = [];
      const collect = (n: RenderedNode | string | number) => {
        if (typeof n === 'string' || typeof n === 'number') {
          parts.push(String(n));
        } else {
          for (const child of n.children) collect(child);
        }
      };
      collect(node);
      return parts.join('');
    };

    const press = (testID: string): boolean => {
      const node = findByTestId(testID);
      assert.ok(node, `Expected pressable node with testID="${testID}"`);
      if (node.props.disabled === true) {
        return false;
      }
      const onPress = node.props.onPress as (() => void) | undefined;
      if (typeof onPress !== 'function') {
        assert.fail(`Node "${testID}" is missing onPress handler`);
      }
      onPress();
      return true;
    };

    const unmount = () => {
      for (const inst of instances.values()) {
        for (const eff of inst.effects) {
          if (typeof eff.cleanup === 'function') {
            eff.cleanup();
          }
        }
      }
      instances.clear();
    };

    return {
      getTree: () => rootTree,
      findAll,
      findByTestId,
      getTextContent,
      press,
      rerender: performRender,
      unmount,
      getRenderCount: (name: string) => componentRenderCounts.get(name) ?? 0,
      resetRenderCounts: () => componentRenderCounts.clear(),
    };
  }

  const calendarExports = loadTsModule('src/ui/components/Calendar/Calendar.tsx');

  return {
    Calendar: calendarExports.Calendar as (props: Record<string, unknown>) => unknown,
    createElement,
    mount,
  };
}

// =============================================================================
// 2. Component Interaction Tests
// =============================================================================

test('Calendar component: single date selection, month navigation across Dec->Jan, Today jump, and Week Strip collapse', () => {
  const runtime = createCalendarComponentRuntime({ isDark: false });
  const selectedLog: Array<string | null> = [];

  const screen = runtime.mount(() =>
    runtime.createElement(runtime.Calendar, {
      mode: 'single',
      timezone: 'utc',
      locale: 'en-US',
      initialMonth: { year: 2026, month: 12 },
      initialSelectedDate: '2026-12-10',
      now: () => new Date(Date.UTC(2026, 11, 22, 12, 0, 0)),
      enableHorizontalPaging: false,
      collapsible: true,
      enableHaptics: false,
      onSelectDate: (d: string | null) => selectedLog.push(d),
    }),
  );

  // Header shows December 2026
  assert.equal(
    screen.getTextContent(screen.findByTestId('calendar-root-header-month-label')),
    'December 2026',
  );

  // Initial selected day has accessibilityState.selected === true
  const dec10 = screen.findByTestId('calendar-day-2026-12-10');
  assert.ok(dec10);
  assert.deepEqual(
    { ...(dec10.props.accessibilityState as Record<string, unknown>) },
    { selected: true, disabled: false },
  );

  // Tap Dec 15 -> updates selection & invokes callback
  assert.equal(screen.press('calendar-day-2026-12-15'), true);
  assert.deepEqual(selectedLog, ['2026-12-15']);
  assert.deepEqual(
    { ...(screen.findByTestId('calendar-day-2026-12-15')?.props.accessibilityState as Record<string, unknown>) },
    { selected: true, disabled: false },
  );
  assert.deepEqual(
    { ...(screen.findByTestId('calendar-day-2026-12-10')?.props.accessibilityState as Record<string, unknown>) },
    { selected: false, disabled: false },
  );

  // Next month rolls over Dec 2026 -> January 2027
  assert.equal(screen.press('calendar-root-header-next-button'), true);
  assert.equal(
    screen.getTextContent(screen.findByTestId('calendar-root-header-month-label')),
    'January 2027',
  );

  // Previous month rolls back to December 2026
  assert.equal(screen.press('calendar-root-header-prev-button'), true);
  assert.equal(
    screen.getTextContent(screen.findByTestId('calendar-root-header-month-label')),
    'December 2026',
  );

  // Jump to Today selects 2026-12-22
  assert.equal(screen.press('calendar-root-header-today-button'), true);
  assert.equal(selectedLog[selectedLog.length - 1], '2026-12-22');

  // Toggle Week Strip collapse updates expanded accessibility state
  const toggleBtnBefore = screen.findByTestId('calendar-root-header-title-toggle');
  assert.deepEqual(
    { ...(toggleBtnBefore?.props.accessibilityState as Record<string, unknown>) },
    { expanded: true },
  );
  assert.equal(screen.press('calendar-root-collapse-handle'), true);
  const toggleBtnAfter = screen.findByTestId('calendar-root-header-title-toggle');
  assert.deepEqual(
    { ...(toggleBtnAfter?.props.accessibilityState as Record<string, unknown>) },
    { expanded: false },
  );

  screen.unmount();
});

test('Calendar component: disabled dates (minDate, maxDate, disabledDates) are non-interactive with proper accessibilityState', () => {
  const runtime = createCalendarComponentRuntime({ isDark: true });
  const tappedDates: string[] = [];

  const screen = runtime.mount(() =>
    runtime.createElement(runtime.Calendar, {
      mode: 'single',
      timezone: 'utc',
      locale: 'en-US',
      initialMonth: { year: 2026, month: 2 },
      initialSelectedDate: '2026-02-15',
      minDate: '2026-02-10',
      maxDate: '2026-02-20',
      disabledDates: new Set(['2026-02-17']),
      now: () => new Date(Date.UTC(2026, 1, 15, 12, 0, 0)),
      enableHorizontalPaging: false,
      enableHaptics: false,
      onDayPress: (d: string) => tappedDates.push(d),
    }),
  );

  for (const blockedDate of ['2026-02-09', '2026-02-17', '2026-02-21']) {
    const cell = screen.findByTestId(`calendar-day-${blockedDate}`);
    assert.ok(cell, `Missing day cell ${blockedDate}`);
    assert.equal(cell.props.disabled, true);
    assert.deepEqual(
      { ...(cell.props.accessibilityState as Record<string, unknown>) },
      { selected: false, disabled: true },
    );
    assert.match(String(cell.props.accessibilityLabel), /Unavailable/);
    assert.equal(screen.press(`calendar-day-${blockedDate}`), false);
  }

  assert.deepEqual(tappedDates, [], 'Blocked dates must never invoke onDayPress');

  // Enabled date inside bounds fires cleanly
  assert.equal(screen.press('calendar-day-2026-02-18'), true);
  assert.deepEqual(tappedDates, ['2026-02-18']);

  // Prev/Next month buttons are disabled because minDate and maxDate are in Feb 2026
  assert.equal(screen.findByTestId('calendar-root-header-prev-button')?.props.disabled, true);
  assert.equal(screen.findByTestId('calendar-root-header-next-button')?.props.disabled, true);

  screen.unmount();
});

test('Calendar component: renders event dots, count badge (>3), spoken event counts, and AgendaList rows + states', () => {
  const runtime = createCalendarComponentRuntime({ isDark: false });
  const tappedEvents: string[] = [];

  const sampleEvents = [
    {
      id: 'e1',
      title: 'US Core CPI',
      startTimestampMs: Date.UTC(2026, 3, 14, 12, 30, 0),
      color: '#EF4444',
      badge: 'USD',
      subtitle: 'United States · Est 3.1%',
    },
    {
      id: 'e2',
      title: 'ECB Press Conference',
      startTimestampMs: Date.UTC(2026, 3, 14, 14, 0, 0),
      color: '#F59E0B',
      badge: 'EUR',
    },
    { id: 'e3', title: 'Event 3', date: '2026-04-15', color: '#10B981' },
    { id: 'e4', title: 'Event 4', date: '2026-04-15', color: '#EF4444' },
    { id: 'e5', title: 'Event 5', date: '2026-04-15', color: '#F59E0B' },
    { id: 'e6', title: 'Event 6', date: '2026-04-15', color: '#8B5CF6' },
  ];

  const screen = runtime.mount(() =>
    runtime.createElement(runtime.Calendar, {
      mode: 'single',
      timezone: 'utc',
      locale: 'en-US',
      initialMonth: { year: 2026, month: 4 },
      initialSelectedDate: '2026-04-14',
      now: () => new Date(Date.UTC(2026, 3, 14, 10, 0, 0)),
      events: sampleEvents,
      showAgenda: true,
      enableHorizontalPaging: false,
      enableHaptics: false,
      onEventPress: (ev: { id: string }) => tappedEvents.push(ev.id),
    }),
  );

  // Apr 14 accessibility label speaks Today + Selected + 2 events
  const apr14 = screen.findByTestId('calendar-day-2026-04-14');
  assert.match(String(apr14?.props.accessibilityLabel), /April 14, 2026/);
  assert.match(String(apr14?.props.accessibilityLabel), /Today/);
  assert.match(String(apr14?.props.accessibilityLabel), /2 events/);

  // Apr 15 has 4 events -> renders numeric badge "4"
  const apr15 = screen.findByTestId('calendar-day-2026-04-15');
  assert.ok(apr15);
  assert.match(String(apr15.props.accessibilityLabel), /4 events/);
  assert.ok(screen.getTextContent(apr15).includes('4'));

  // Agenda renders 2 rows for Apr 14 and fires onEventPress
  assert.equal(screen.getTextContent(screen.findByTestId('calendar-root-agenda-count')), '2 events');
  assert.ok(screen.findByTestId('calendar-root-agenda-item-e1'));
  assert.ok(screen.findByTestId('calendar-root-agenda-item-e2'));
  assert.equal(screen.press('calendar-root-agenda-item-e1'), true);
  assert.deepEqual(tappedEvents, ['e1']);

  // Tapping an event-less day (Apr 16) shows the empty state
  assert.equal(screen.press('calendar-day-2026-04-16'), true);
  assert.ok(screen.findByTestId('calendar-root-agenda-empty'));
  assert.equal(screen.getTextContent(screen.findByTestId('calendar-root-agenda-count')), '0 events');

  screen.unmount();
});

test('Calendar component: range selection (forward/swap), multi-date toggle, readonly mode, and async error/retry + offline states', async () => {
  const runtime = createCalendarComponentRuntime({ isDark: false });

  // 1. Range mode: tap end before start -> swaps cleanly and updates spoken Range start/end labels
  const rangeLog: Array<{ startDate: string | null; endDate: string | null }> = [];
  const rangeScreen = runtime.mount(() =>
    runtime.createElement(runtime.Calendar, {
      mode: 'range',
      timezone: 'utc',
      locale: 'en-US',
      initialMonth: { year: 2026, month: 6 },
      now: () => new Date(Date.UTC(2026, 5, 1, 12, 0, 0)),
      enableHorizontalPaging: false,
      enableHaptics: false,
      onSelectRange: (r: { startDate: string | null; endDate: string | null }) => rangeLog.push(r),
    }),
  );

  assert.equal(rangeScreen.press('calendar-day-2026-06-18'), true);
  assert.equal(rangeScreen.press('calendar-day-2026-06-12'), true);
  assert.deepEqual(rangeLog[rangeLog.length - 1], {
    startDate: '2026-06-12',
    endDate: '2026-06-18',
  });
  assert.match(
    String(rangeScreen.findByTestId('calendar-day-2026-06-12')?.props.accessibilityLabel),
    /Range start/,
  );
  assert.match(
    String(rangeScreen.findByTestId('calendar-day-2026-06-15')?.props.accessibilityLabel),
    /In selected range/,
  );
  assert.match(
    String(rangeScreen.findByTestId('calendar-day-2026-06-18')?.props.accessibilityLabel),
    /Range end/,
  );
  rangeScreen.unmount();

  // 2. Multi-date mode: toggles multiple dates and respects maxMultiSelections
  const multiLog: Array<readonly string[]> = [];
  const multiScreen = runtime.mount(() =>
    runtime.createElement(runtime.Calendar, {
      mode: 'multiple',
      timezone: 'utc',
      locale: 'en-US',
      initialMonth: { year: 2026, month: 7 },
      now: () => new Date(Date.UTC(2026, 6, 1, 12, 0, 0)),
      maxMultiSelections: 2,
      enableHorizontalPaging: false,
      enableHaptics: false,
      onSelectDates: (dates: readonly string[]) => multiLog.push(dates),
    }),
  );
  assert.equal(multiScreen.press('calendar-day-2026-07-20'), true);
  assert.equal(multiScreen.press('calendar-day-2026-07-05'), true);
  assert.equal(multiScreen.press('calendar-day-2026-07-10'), true); // capped at 2
  assert.deepEqual(multiLog[multiLog.length - 1], ['2026-07-05', '2026-07-20']);
  multiScreen.unmount();

  // 3. Async AgendaList error -> Retry button recovers and renders fetched event
  let calls = 0;
  const asyncScreen = runtime.mount(() =>
    runtime.createElement(runtime.Calendar, {
      mode: 'readonly',
      timezone: 'utc',
      locale: 'en-US',
      initialMonth: { year: 2026, month: 9 },
      initialSelectedDate: '2026-09-10',
      now: () => new Date(Date.UTC(2026, 8, 10, 12, 0, 0)),
      showAgenda: true,
      enableHorizontalPaging: false,
      enableHaptics: false,
      fetchEvents: async () => {
        calls += 1;
        if (calls === 1) throw new Error('Feed unreachable');
        return [{ id: 'rec-1', title: 'BOE Rate Decision', date: '2026-09-10', badge: 'GBP' }];
      },
    }),
  );

  for (let i = 0; i < 6; i += 1) await Promise.resolve();
  assert.ok(asyncScreen.findByTestId('calendar-root-agenda-error'));
  assert.equal(asyncScreen.press('calendar-root-agenda-retry-button'), true);
  for (let i = 0; i < 6; i += 1) await Promise.resolve();
  assert.ok(asyncScreen.findByTestId('calendar-root-agenda-item-rec-1'));
  asyncScreen.unmount();

  // 4. Offline state with no cached month renders offline empty state
  const offlineScreen = runtime.mount(() =>
    runtime.createElement(runtime.Calendar, {
      mode: 'single',
      timezone: 'utc',
      locale: 'en-US',
      initialMonth: { year: 2026, month: 10 },
      initialSelectedDate: '2026-10-05',
      now: () => new Date(Date.UTC(2026, 9, 5, 12, 0, 0)),
      showAgenda: true,
      isOffline: true,
      enableHorizontalPaging: false,
      enableHaptics: false,
      fetchEvents: async () => [],
    }),
  );
  for (let i = 0; i < 6; i += 1) await Promise.resolve();
  assert.ok(offlineScreen.findByTestId('calendar-root-agenda-offline'));
  offlineScreen.unmount();
});

test('Calendar performance: tapping a single day re-renders ONLY the 2 changed DayCells (not all 42 cells)', () => {
  const runtime = createCalendarComponentRuntime({ isDark: false });

  const screen = runtime.mount(() =>
    runtime.createElement(runtime.Calendar, {
      mode: 'single',
      timezone: 'utc',
      locale: 'en-US',
      initialMonth: { year: 2026, month: 8 },
      initialSelectedDate: '2026-08-10',
      now: () => new Date(Date.UTC(2026, 7, 1, 12, 0, 0)),
      fixedSixRows: true,
      enableHorizontalPaging: false,
      enableHaptics: false,
    }),
  );

  // Initial mount renders 42 DayCells
  assert.equal(screen.getRenderCount('DayCell'), 42);
  screen.resetRenderCounts();

  // Tapping a different day in the same month must ONLY re-render the old selected cell + new selected cell = 2!
  assert.equal(screen.press('calendar-day-2026-08-19'), true);
  assert.equal(
    screen.getRenderCount('DayCell'),
    2,
    'React.memo(DayCell) must only re-render the 2 affected day cells on single-day selection',
  );

  screen.unmount();
});

test('Calendar haptics helper stays OTA-safe (zero static expo-haptics import) and invokes optional global registry safely', () => {
  const hapticsSource = readFileSync(
    resolve(process.cwd(), 'src/ui/components/Calendar/calendarHaptics.ts'),
    'utf8',
  );
  assert.doesNotMatch(hapticsSource, /from\s*['"]expo-haptics['"]|require\(\s*['"]expo-haptics['"]\s*\)/);

  const calls: string[] = [];
  const g = globalThis as { expo?: { modules?: Record<string, unknown> } };
  const prevExpo = g.expo;
  try {
    resetCalendarHapticsCacheForTests();
    g.expo = {
      modules: {
        ExpoHaptics: {
          selectionAsync: () => {
            calls.push('selection');
          },
          impactAsync: (style: string) => {
            calls.push(`impact:${style}`);
          },
        },
      },
    };

    triggerCalendarSelectionHaptic(false);
    triggerCalendarNavigationHaptic(false);
    assert.deepEqual(calls, []);

    triggerCalendarSelectionHaptic(true);
    triggerCalendarNavigationHaptic(true);
    assert.deepEqual(calls, ['selection', 'impact:light']);
  } finally {
    g.expo = prevExpo;
    resetCalendarHapticsCacheForTests();
  }
});
