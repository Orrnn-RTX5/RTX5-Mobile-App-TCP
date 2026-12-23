// =============================================================================
// FILE: src/ui/components/Calendar/CalendarCrud.test.ts
//
// Component tests for `<EventFormModal />` and `<ConflictResolutionModal />`
// running in pure Node (`tsx --test`):
//   - Zero dormant `<Modal visible={false}>` mounts
//   - Zod validation (`endAt <= startAt`, missing title, invalid YYYY-MM-DD)
//   - Create all-day recurring event with reminder
//   - Edit recurring event with `scope: 'following'` & optimistic `expectedVersion`
//   - Delete recurring event with chosen scope
//   - `409 Conflict` dialog actions (`onReloadServer` vs `onOverwriteWithLocal`)
// =============================================================================

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';

import * as calendarDateModule from '../../../utils/calendarDate';
import * as calendarRecurrenceModule from '../../../utils/calendarRecurrence';
import * as calendarTypesModule from '../../../types/calendar';
import * as typographyModule from '../../theme/typography';
import * as glassModule from '../../theme/glass';
import * as overlayModalPropsModule from '../../overlayModalProps';
import type { EventFormSubmitPayload } from './EventFormModal';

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
}

function isVNode(value: unknown): value is ComponentVNode {
  return Boolean(value && typeof value === 'object' && (value as ComponentVNode).$$vnode === true);
}

function createModalTestRuntime() {
  const instances = new Map<string, InstanceState>();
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

  function createElement(
    type: unknown,
    rawProps: Record<string, unknown> | null,
    ...rawChildren: unknown[]
  ): ComponentVNode {
    const props: Record<string, unknown> = rawProps ? { ...rawProps } : {};
    const key = (props.key as string | number | undefined) ?? null;
    delete props.key;
    if (rawChildren.length === 1) props.children = rawChildren[0];
    else if (rawChildren.length > 1) props.children = rawChildren;
    return { $$vnode: true, type, props, key };
  }

  const mockReact = {
    createElement,
    memo: <P extends Record<string, unknown>>(fn: (props: P) => unknown) => fn,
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
        if (isRendering) pendingRerender = true;
        else scheduledRender?.();
      };
      return [inst.states[idx] as T, setState];
    },
    useRef<T>(initial: T) {
      const inst = currentInstance!;
      const idx = refCursor++;
      if (!inst.refs[idx]) inst.refs[idx] = { current: initial };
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
    useEffect(fn: () => (() => void) | void, deps?: readonly unknown[]) {
      const inst = currentInstance!;
      const idx = effectCursor++;
      const prev = inst.effects[idx];
      if (!prev) inst.effects[idx] = { deps, cleanup: undefined, pending: fn };
      else if (depsChanged(prev.deps, deps)) {
        prev.deps = deps;
        prev.pending = fn;
      }
    },
  };

  const mockReactNative = {
    View: 'View',
    Text: 'Text',
    TextInput: 'TextInput',
    ScrollView: 'ScrollView',
    Modal: 'Modal',
    KeyboardAvoidingView: 'KeyboardAvoidingView',
    ActivityIndicator: 'ActivityIndicator',
    Platform: { OS: 'ios' },
    StyleSheet: { create: <T extends Record<string, unknown>>(s: T): T => s, hairlineWidth: 0.5 },
  };

  const mockFastPressable = {
    FastPressable: (props: Record<string, unknown>) =>
      createElement('FastPressable', props, props.children),
  };

  const mockIonicons = {
    __esModule: true,
    default: (props: Record<string, unknown>) => createElement('Ionicons', props),
  };

  const cache = new Map<string, Record<string, unknown>>();
  function loadTsx(relativePath: string): Record<string, unknown> {
    const abs = resolve(process.cwd(), relativePath);
    if (cache.has(abs)) return cache.get(abs)!;
    const compiled = ts.transpileModule(readFileSync(abs, 'utf8'), {
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.React,
      },
    }).outputText;
    const exportsObj: Record<string, unknown> = {};
    cache.set(abs, exportsObj);
    runInNewContext(compiled, {
      exports: exportsObj,
      module: { exports: exportsObj },
      React: mockReact,
      require: (id: string) => {
        if (id === 'react') return { __esModule: true, default: mockReact, ...mockReact };
        if (id === 'react-native') return mockReactNative;
        if (id === '@expo/vector-icons/Ionicons') return mockIonicons;
        if (id === 'react-native-safe-area-context') {
          return { useSafeAreaInsets: () => ({ top: 44, bottom: 34, left: 0, right: 0 }) };
        }
        if (id === '../../overlayModalProps') return overlayModalPropsModule;
        if (id === '../FastPressable') return mockFastPressable;
        if (id === '../../theme/useTheme') return { useTheme: () => glassModule.GDark };
        if (id === '../../../state/themeMode') return { useIsDarkTheme: () => true };
        if (id === '../../theme/typography') return typographyModule;
        if (id === '../../../types/calendar') return calendarTypesModule;
        if (id === '../../../utils/calendarDate') return calendarDateModule;
        if (id === '../../../utils/calendarRecurrence') return calendarRecurrenceModule;
        if (id === './styles') return { CALENDAR_MIN_TOUCH_TARGET: 44 };
        throw new Error(`Unmapped import "${id}" in CalendarCrud.test.ts`);
      },
      Date,
      Error,
      Intl,
      Map,
      Math,
      Number,
      Object,
      Promise,
      Set,
      String,
      Array,
      console,
    });
    return exportsObj;
  }

  function renderNode(node: unknown, path: string): (RenderedNode | string | number)[] {
    if (node === null || node === undefined || typeof node === 'boolean') return [];
    if (typeof node === 'string' || typeof node === 'number') return [node];
    if (Array.isArray(node)) {
      const out: (RenderedNode | string | number)[] = [];
      for (let i = 0; i < node.length; i += 1) {
        out.push(...renderNode(node[i], `${path}/${i}`));
      }
      return out;
    }
    if (!isVNode(node)) return [];
    if (typeof node.type === 'function') {
      const fn = node.type as (p: Record<string, unknown>) => unknown;
      const instPath = `${path}/${fn.name || 'Comp'}`;
      let inst = instances.get(instPath);
      if (!inst) {
        inst = { states: [], refs: [], memos: [], effects: [] };
        instances.set(instPath, inst);
      }
      const prev = currentInstance;
      const cursors = [stateCursor, refCursor, memoCursor, effectCursor];
      currentInstance = inst;
      stateCursor = 0;
      refCursor = 0;
      memoCursor = 0;
      effectCursor = 0;
      const out = fn(node.props);
      currentInstance = prev;
      [stateCursor, refCursor, memoCursor, effectCursor] = cursors;
      return renderNode(out, instPath);
    }
    return [
      {
        type: String(node.type),
        props: node.props,
        children: renderNode(node.props.children, `${path}/${String(node.type)}`),
      },
    ];
  }

  function mount(factory: () => ComponentVNode) {
    let root: RenderedNode | null = null;
    const flush = () => {
      for (const inst of instances.values()) {
        for (const eff of inst.effects) {
          if (eff.pending) {
            const run = eff.pending;
            eff.pending = null;
            if (typeof eff.cleanup === 'function') eff.cleanup();
            eff.cleanup = run();
          }
        }
      }
    };
    const render = () => {
      let guard = 0;
      do {
        pendingRerender = false;
        isRendering = true;
        const nodes = renderNode(factory(), 'root');
        root = (nodes[0] as RenderedNode | undefined) ?? null;
        isRendering = false;
        flush();
        guard += 1;
      } while (pendingRerender && guard < 15);
    };
    scheduledRender = render;
    render();

    const findByTestId = (testID: string): RenderedNode | null => {
      let found: RenderedNode | null = null;
      const walk = (n: RenderedNode | string | number | null) => {
        if (!n || typeof n !== 'object' || found) return;
        if (n.props.testID === testID) {
          found = n;
          return;
        }
        for (const c of n.children) walk(c);
      };
      walk(root);
      return found;
    };

    const getText = (n: RenderedNode | null): string => {
      if (!n) return '';
      const buf: string[] = [];
      const walk = (x: RenderedNode | string | number) => {
        if (typeof x === 'string' || typeof x === 'number') buf.push(String(x));
        else for (const c of x.children) walk(c);
      };
      walk(n);
      return buf.join('');
    };

    const press = (testID: string) => {
      const node = findByTestId(testID);
      assert.ok(node, `Missing node ${testID}`);
      const fn = node.props.onPress as (() => void) | undefined;
      if (typeof fn !== 'function') assert.fail(`Node ${testID} missing onPress`);
      fn();
    };

    const changeText = (testID: string, value: string) => {
      const node = findByTestId(testID);
      assert.ok(node, `Missing input ${testID}`);
      const fn = node.props.onChangeText as ((v: string) => void) | undefined;
      if (typeof fn !== 'function') assert.fail(`Input ${testID} missing onChangeText`);
      fn(value);
    };

    return { getRoot: () => root, findByTestId, getText, press, changeText };
  }

  const EventFormModal = loadTsx('src/ui/components/Calendar/EventFormModal.tsx').EventFormModal as (
    p: Record<string, unknown>,
  ) => unknown;
  const ConflictResolutionModal = loadTsx(
    'src/ui/components/Calendar/ConflictResolutionModal.tsx',
  ).ConflictResolutionModal as (p: Record<string, unknown>) => unknown;

  return { EventFormModal, ConflictResolutionModal, createElement, mount };
}

test('EventFormModal renders null when closed, validates Zod constraints, and submits all-day recurring create payload', () => {
  const rt = createModalTestRuntime();

  // Dormant guard: visible=false returns null
  const closed = rt.mount(() =>
    rt.createElement(rt.EventFormModal, {
      visible: false,
      mode: 'create',
      initialDate: '2026-12-22',
      calendars: [],
      defaultTimezone: 'UTC',
      onClose: () => undefined,
      onSubmit: () => undefined,
    }),
  );
  assert.equal(closed.getRoot(), null);

  // Open create flow
  const submitted: EventFormSubmitPayload[] = [];
  const open = rt.mount(() =>
    rt.createElement(rt.EventFormModal, {
      visible: true,
      mode: 'create',
      initialDate: '2026-12-22',
      calendars: [
        { id: 'cal-desk', name: 'Desk', color: '#347DFF', timezone: 'UTC', isDefault: true, isVisible: true, isOwned: true, permission: 'admin' },
      ],
      defaultTimezone: 'UTC',
      onClose: () => undefined,
      onSubmit: (payload: EventFormSubmitPayload) => submitted.push(payload),
    }),
  );

  // Submitting with empty title shows inline validation error & blocks submit
  open.press('calendar-event-form-modal-save');
  assert.equal(submitted.length, 0);
  assert.match(open.getText(open.findByTestId('calendar-event-form-modal-error')), /Title is required/);

  // Submitting timed event with endTime <= startTime shows validation error
  open.changeText('calendar-event-form-modal-title-input', 'CPI Release');
  open.changeText('calendar-event-form-modal-start-time-input', '14:00');
  open.changeText('calendar-event-form-modal-end-time-input', '13:00');
  open.press('calendar-event-form-modal-save');
  assert.equal(submitted.length, 0);
  assert.match(
    open.getText(open.findByTestId('calendar-event-form-modal-error')),
    /End time must be after start time/,
  );

  // Toggle all-day, set Weekly recurrence & 30m reminder, and save cleanly
  open.press('calendar-event-form-modal-allday-toggle');
  open.press('calendar-event-form-modal-repeat-WEEKLY');
  open.press('calendar-event-form-modal-reminder-30');
  open.press('calendar-event-form-modal-save');

  assert.equal(submitted.length, 1);
  assert.equal(submitted[0].mode, 'create');
  assert.equal(submitted[0].createInput?.calendarId, 'cal-desk');
  assert.equal(submitted[0].createInput?.title, 'CPI Release');
  assert.equal(submitted[0].createInput?.isAllDay, true);
  assert.equal(submitted[0].createInput?.startDate, '2026-12-22');
  assert.equal(submitted[0].createInput?.rrule, 'FREQ=WEEKLY');
  assert.deepEqual(submitted[0].createInput?.reminders, [{ offsetMinutes: 30, channel: 'push' }]);
});

test('EventFormModal edit mode handles recurring scope selection, optimistic version, and delete', () => {
  const rt = createModalTestRuntime();
  const submitted: EventFormSubmitPayload[] = [];
  const deleted: Array<{ id: string; scope: string }> = [];

  const screen = rt.mount(() =>
    rt.createElement(rt.EventFormModal, {
      visible: true,
      mode: 'edit',
      initialDate: '2026-12-22',
      initialEvent: {
        id: 'ev-rec-1',
        calendarId: 'cal-1',
        title: 'Weekly Macro Sync',
        isAllDay: false,
        startAt: '2026-12-22T09:00:00.000Z',
        endAt: '2026-12-22T10:00:00.000Z',
        timezone: 'UTC',
        rrule: 'FREQ=WEEKLY',
        status: 'confirmed',
        reminders: [{ offsetMinutes: 15, channel: 'push' }],
        version: 4,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-10T00:00:00.000Z',
      },
      calendars: [],
      defaultTimezone: 'UTC',
      onClose: () => undefined,
      onSubmit: (p: EventFormSubmitPayload) => submitted.push(p),
      onDelete: (id: string, scope: string) => deleted.push({ id, scope }),
    }),
  );

  // Switch recurring edit scope to 'following', change title, and save
  screen.press('calendar-event-form-modal-scope-following');
  screen.changeText('calendar-event-form-modal-title-input', 'Weekly Macro Sync (Updated)');
  screen.press('calendar-event-form-modal-save');

  assert.equal(submitted.length, 1);
  assert.equal(submitted[0].mode, 'edit');
  assert.equal(submitted[0].eventId, 'ev-rec-1');
  assert.equal(submitted[0].expectedVersion, 4);
  assert.equal(submitted[0].scope, 'following');
  assert.equal(submitted[0].updateInput?.title, 'Weekly Macro Sync (Updated)');

  // Delete invokes onDelete with active scope
  screen.press('calendar-event-form-modal-delete');
  assert.deepEqual(deleted, [{ id: 'ev-rec-1', scope: 'following' }]);
});

test('ConflictResolutionModal renders 409 conflict details and wires reload vs overwrite actions', () => {
  const rt = createModalTestRuntime();
  const actions: string[] = [];

  const screen = rt.mount(() =>
    rt.createElement(rt.ConflictResolutionModal, {
      visible: true,
      conflictVersion: 7,
      serverEvent: {
        id: 'ev-1',
        calendarId: 'cal-1',
        title: 'Server Edited Title',
        isAllDay: false,
        startAt: '2026-12-22T09:00:00.000Z',
        endAt: '2026-12-22T10:00:00.000Z',
        timezone: 'UTC',
        status: 'confirmed',
        reminders: [],
        version: 7,
        createdAt: '2026-12-01T00:00:00.000Z',
        updatedAt: '2026-12-22T00:00:00.000Z',
      },
      onReloadServer: () => actions.push('reload'),
      onOverwriteWithLocal: () => actions.push('overwrite'),
      onDismiss: () => actions.push('dismiss'),
    }),
  );

  assert.match(screen.getText(screen.getRoot()), /Server Edited Title/);
  assert.match(screen.getText(screen.getRoot()), /v7/);
  screen.press('calendar-conflict-modal-reload');
  screen.press('calendar-conflict-modal-overwrite');
  assert.deepEqual(actions, ['reload', 'overwrite']);
});
