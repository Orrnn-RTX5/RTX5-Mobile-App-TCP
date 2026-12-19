import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import ts from 'typescript';
import type { MailMessage } from '../../api/mail';

type Element = { type: string; props: Record<string, any>; children: unknown[] };
type Hook = { value?: any; dependencies?: unknown[]; cleanup?: () => void };

const readSource = (relPath: string) => readFileSync(resolve(process.cwd(), relPath), 'utf8');
const flushAsync = () => new Promise<void>((resolve) => setImmediate(resolve));
const stableTranslate = (k: string) => k;
const stableTheme = { text: '#fff', textMuted: '#888', textSub: '#aaa', accent: '#347DFF' };
const stableInsets = { top: 24, bottom: 20, left: 16, right: 16 };

function descendants(tree: unknown, predicate: (el: Element) => boolean): Element[] {
  if (!tree || typeof tree !== 'object') return [];
  if (Array.isArray(tree)) return tree.flatMap((child) => descendants(child, predicate));
  const el = tree as Element;
  return [
    ...(predicate(el) ? [el] : []),
    ...(el.children ?? []).flatMap((child) => descendants(child, predicate)),
  ];
}

test('MailboxScreen resets state synchronously on cacheNamespace switch, surfaces delete errors in list view, and handles Android Back', async () => {
  const compiled = ts.transpileModule(readSource('src/features/mail/MailboxScreen.tsx'), {
    compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React },
  }).outputText;

  const hooks: Hook[] = [];
  let hookIndex = 0;
  let dirty = false;
  let mounted = true;
  let pendingEffects: Array<() => void> = [];

  const nextHook = () => hooks[hookIndex++] ?? (hooks[hookIndex - 1] = {});
  const changed = (hook: Hook, deps?: unknown[]) =>
    !deps ||
    !hook.dependencies ||
    deps.length !== hook.dependencies.length ||
    deps.some((v, i) => !Object.is(v, hook.dependencies![i]));

  const react = {
    Fragment: 'Fragment',
    memo: <T,>(c: T) => c,
    createElement: (type: any, props: Record<string, any> | null, ...children: unknown[]): Element => ({
      type: typeof type === 'function' ? type.name || 'Component' : String(type),
      props: props ?? {},
      children: children.flat(Infinity),
    }),
    useState: (initial: unknown) => {
      const hook = nextHook();
      if (!('value' in hook)) hook.value = typeof initial === 'function' ? (initial as () => unknown)() : initial;
      return [
        hook.value,
        (next: unknown) => {
          if (!mounted) return;
          const resolved = typeof next === 'function' ? (next as (prev: unknown) => unknown)(hook.value) : next;
          if (!Object.is(resolved, hook.value)) {
            hook.value = resolved;
            dirty = true;
          }
        },
      ];
    },
    useRef: (initial: unknown) => {
      const hook = nextHook();
      if (!('value' in hook)) hook.value = { current: initial };
      return hook.value;
    },
    useMemo: (factory: () => unknown, deps: unknown[]) => {
      const hook = nextHook();
      if (changed(hook, deps)) {
        hook.value = factory();
        hook.dependencies = deps;
      }
      return hook.value;
    },
    useCallback: (cb: unknown, deps: unknown[]) => react.useMemo(() => cb, deps),
    useEffect: (effect: () => void | (() => void), deps?: unknown[]) => {
      const hook = nextHook();
      if (!changed(hook, deps)) return;
      hook.dependencies = deps;
      pendingEffects.push(() => {
        hook.cleanup?.();
        const cleanup = effect();
        hook.cleanup = typeof cleanup === 'function' ? cleanup : undefined;
      });
    },
    useSyncExternalStore: (subscribe: (cb: () => void) => () => void, snap: () => unknown) => {
      const hook = nextHook();
      if (!hook.cleanup) hook.cleanup = subscribe(() => { dirty = true; });
      return snap();
    },
  };

  let activeNamespace = 'orrnn:1001:nonceA:1';
  const sessionListeners = new Set<() => void>();
  const switchNamespace = (next: string) => {
    activeNamespace = next;
    sessionListeners.forEach((l) => l());
  };

  const mailByNamespace: Record<string, MailMessage[]> = {
    'orrnn:1001:nonceA:1': [
      { id: '1', subject: 'Account A Margin Notice', body: 'Secret A', from: 'Broker A', timestamp: 1700000100, read: false },
    ],
    'orrnn:2002:nonceB:2': [
      { id: '2', subject: 'Account B Welcome', body: 'Welcome B', from: 'Broker B', timestamp: 1700000200, read: true },
    ],
  };

  const accountDetailsById: Record<string, { id: string; credentials: { accessToken: string } }> = {
    '1001': { id: '1001', credentials: { accessToken: 'tok-a' } },
    '2002': { id: '2002', credentials: { accessToken: 'tok-b' } },
  };
  const pendingListResolverRef: { current: ((msgs: MailMessage[]) => void) | null } = { current: null };
  let deferNextList = false;
  const backHandlerRef: { current: (() => boolean) | null } = { current: null };
  let lastAlertButtons: Array<{ text: string; onPress?: () => void }> = [];
  let deleteShouldFail = false;

  const modules: Record<string, unknown> = {
    react: { ...react, default: react },
    '@expo/vector-icons/Ionicons': { default: 'Ionicons' },
    '@react-navigation/native': { useIsFocused: () => true },
    'expo-router': { router: { back() {} } },
    'react-native': {
      ActivityIndicator: 'ActivityIndicator',
      Alert: {
        alert: (_title: string, _msg: string, buttons: Array<{ text: string; onPress?: () => void }>) => {
          lastAlertButtons = buttons;
        },
      },
      BackHandler: {
        addEventListener: (_evt: string, cb: () => boolean) => {
          backHandlerRef.current = cb;
          return { remove: () => { backHandlerRef.current = null; } };
        },
      },
      FlatList: 'FlatList',
      KeyboardAvoidingView: 'KeyboardAvoidingView',
      Platform: { OS: 'android' },
      RefreshControl: 'RefreshControl',
      ScrollView: 'ScrollView',
      StyleSheet: { create: (s: any) => s, hairlineWidth: 1 },
      Text: 'Text',
      TextInput: 'TextInput',
      View: 'View',
    },
    'react-native-safe-area-context': {
      useSafeAreaInsets: () => stableInsets,
    },
    '../../api/mail': {
      listMail: async ({ cacheNamespace }: { cacheNamespace?: string }) => {
        const ns = cacheNamespace ?? activeNamespace;
        if (deferNextList) {
          deferNextList = false;
          return await new Promise<MailMessage[]>((resolve) => { pendingListResolverRef.current = resolve; });
        }
        return mailByNamespace[ns] ?? [];
      },
      markMailRead: async () => ({ id: '1', read: true }),
      deleteMail: async () => {
        if (deleteShouldFail) {
          throw new Error('Delete failed on server');
        }
        return { id: '1', deleted: true };
      },
      replyMail: async () => ({ success: true, message: 'Sent' }),
      MailServiceUnavailableError: class extends Error {},
      MailUnauthenticatedError: class extends Error {},
    },
    '../../i18n/useTranslation': { useTranslation: () => ({ t: stableTranslate }) },
    '../../state/activeBrokerSession': {
      getActiveBrokerSession: () => (activeNamespace ? { cacheNamespace: activeNamespace } : null),
      subscribeActiveBrokerSession: (cb: () => void) => {
        sessionListeners.add(cb);
        return () => sessionListeners.delete(cb);
      },
    },
    '../../state/themeMode': { useIsDarkTheme: () => true },
    '../../state/userPreferences': {
      useUserPreferences: (sel: (s: any) => unknown) => {
        const id = activeNamespace.split(':')[1] ?? '1001';
        return sel({
          isLoggedIn: true,
          brokerId: 'orrnn',
          accountDetails: accountDetailsById[id] ?? accountDetailsById['1001'],
        });
      },
    },
    '../../ui/components/FastPressable': { FastPressable: 'FastPressable' },
    '../../ui/components/Screen': { Screen: 'Screen' },
    '../../ui/components/sidebarDestinationHostController': { hideSidebarDestination: () => false },
    '../../ui/theme/glass': { GDark: { bg: '#000' }, GLight: { bg: '#fff' } },
    '../../ui/theme/typography': await import('../../ui/theme/typography'),
    '../../ui/theme/useTheme': { useTheme: () => stableTheme },
    '../../utils/navigation': { safeRouterBack() {} },
    '../settings/accountConnectionStatus': { hasAuthenticatedAccountSession: () => true },
  };

  const exportsObj: { MailboxScreenInner?: (p: { isScreenFocused: boolean }) => Element } = {};
  runInNewContext(compiled, {
    exports: exportsObj,
    AbortController,
    Date,
    require: (name: string) => {
      assert.ok(name in modules, `unexpected MailboxScreen dependency: ${name}`);
      return modules[name];
    },
  });

  const render = () => {
    let tree: Element;
    let passes = 0;
    do {
      assert.ok(++passes < 25, 'render loop detected');
      dirty = false;
      hookIndex = 0;
      tree = exportsObj.MailboxScreenInner!({ isScreenFocused: true });
      const effects = pendingEffects;
      pendingEffects = [];
      effects.forEach((e) => e());
    } while (dirty);
    return tree!;
  };

  // 1) Initial load for Account A
  let tree = render();
  await flushAsync();
  tree = render();
  const listA = descendants(tree, (el) => el.type === 'MailboxVirtualList')[0];
  assert.ok(listA);
  assert.equal(listA.props.messages.length, 1);
  assert.equal(listA.props.messages[0].message.subject, 'Account A Margin Notice');

  // 2) Delete failure in list view MUST surface error banner (not silently swallowed!)
  deleteShouldFail = true;
  listA.props.onDeleteMessage(listA.props.messages[0].message);
  const confirmDelete = lastAlertButtons.find((b) => b.text === 'Delete');
  assert.ok(confirmDelete?.onPress);
  confirmDelete!.onPress!();
  await flushAsync();
  tree = render();
  const listErrorBanner = descendants(tree, (el) => el.props.testID === 'mailbox-feedback-banner')[0];
  assert.ok(listErrorBanner, 'list view must render error feedback banner when row delete fails');
  assert.match(JSON.stringify(listErrorBanner), /Delete failed on server/);

  // 3) Open message detail + open reply composer -> Android Back closes reply first, then detail, then passes through
  listA.props.onOpenMessage(listA.props.messages[0].message);
  tree = render();
  const replyToggle = descendants(tree, (el) => el.props.latencyLabel === 'mailbox.reply.toggle')[0];
  assert.ok(replyToggle);
  replyToggle.props.onPress();
  tree = render();
  assert.equal(descendants(tree, (el) => el.type === 'MailboxReplyComposer').length, 1);
  assert.ok(backHandlerRef.current);
  assert.equal(backHandlerRef.current(), true, 'first Back closes reply composer');
  tree = render();
  assert.equal(descendants(tree, (el) => el.type === 'MailboxReplyComposer').length, 0);
  assert.equal(descendants(tree, (el) => el.props.latencyLabel === 'mailbox.reply.toggle').length, 1, 'still on detail view');
  assert.ok(backHandlerRef.current);
  assert.equal(backHandlerRef.current(), true, 'second Back closes detail view');
  tree = render();
  assert.equal(descendants(tree, (el) => el.type === 'MailboxVirtualList').length, 1, 'back on list view');
  assert.ok(backHandlerRef.current);
  assert.equal(backHandlerRef.current(), false, 'third Back on list view delegates to navigator');

  // 4) Switch active account cacheNamespace while Account A message detail + reply are open ->
  //    MUST synchronously reset to loading with zero Account A mail rendered or merged into Account B!
  listA.props.onOpenMessage(listA.props.messages[0].message);
  tree = render();
  descendants(tree, (el) => el.props.latencyLabel === 'mailbox.reply.toggle')[0].props.onPress();
  tree = render();
  assert.equal(descendants(tree, (el) => el.type === 'MailboxReplyComposer').length, 1);

  deferNextList = true;
  switchNamespace('orrnn:2002:nonceB:2');
  tree = render();
  assert.equal(descendants(tree, (el) => el.type === 'MailboxVirtualList').length, 0, 'Account A list must be cleared immediately');
  assert.equal(descendants(tree, (el) => el.type === 'MailboxReplyComposer').length, 0, 'Account A reply composer must be cleared immediately');
  assert.equal(descendants(tree, (el) => el.props.testID === 'mailbox-feedback-banner').length, 0, 'Account A feedback must be cleared');
  assert.doesNotMatch(JSON.stringify(tree), /Account A Margin Notice/, 'zero Account A content visible after namespace switch');

  // Resolve Account B's mail
  assert.ok(pendingListResolverRef.current);
  pendingListResolverRef.current(mailByNamespace['orrnn:2002:nonceB:2']);
  await flushAsync();
  tree = render();
  const listB = descendants(tree, (el) => el.type === 'MailboxVirtualList')[0];
  assert.ok(listB);
  assert.equal(listB.props.messages.length, 1);
  assert.equal(listB.props.messages[0].message.subject, 'Account B Welcome');

  mounted = false;
  hooks.forEach((h) => h.cleanup?.());

  // Source contracts: single bottom safe-area inset (noBottomInset), horizontal insets, zero raw numeric fontSize
  const source = readSource('src/features/mail/MailboxScreen.tsx');
  assert.match(source, /<Screen style=\{styles\.screen\} noBottomInset noSideInset>/);
  assert.match(source, /insets\.left,\s*insets\.right/);
  assert.doesNotMatch(source, /fontSize:\s*\d+/);
});
