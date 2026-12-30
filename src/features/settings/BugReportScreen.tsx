// =============================================================================
// FILE: src/features/settings/BugReportScreen.tsx
//
// WHAT THIS FILE DOES (in simple words):
// Displays the "Report a Bug" screen where signed-in users can describe a
// problem, pick a category, attach screenshots or text logs, review
// each attachment for sensitive info before sending, and submit the report to
// the broker backend.
//
// HOW IT WORKS:
// - Loads broker-specific categories, default severity, and attachment limits from
//   loadBugReportOptions.
// - Automatically saves in-progress drafts per active broker/account session
//   (`sessionScope`) so switching accounts never leaks one account's draft into
//   another.
// - Warns before discarding unsaved edits or canceling an in-flight upload
//   (handling header Back, Android hardware Back, and navigation `beforeRemove`).
// - Requires the user to preview and confirm each new attachment is safe to
//   share before submission, tracks upload progress, and displays a copyable
//   report reference ID once accepted.
// =============================================================================

import Ionicons from '@expo/vector-icons/Ionicons';
import NetInfo from '@react-native-community/netinfo';
import { useNavigation, usePathname, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  BackHandler,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  BUG_REPORT_MAX_ATTACHMENT_BYTES,
  BUG_REPORT_MAX_ATTACHMENT_MB,
  BUG_REPORT_MAX_ATTACHMENTS,
  BugReportError,
  loadBugReportOptions,
  submitBugReport,
  truncateUtf8,
  utf8Bytes,
  validateBugReport,
  type BugReportAttachment,
  type BugReportDraft,
  type BugReportOption,
  type BugReportOptions,
  type BugReportSubmission,
  type BugReportValidationErrors,
} from '../../api/bugReports';
import { useInvestorReadOnlySession } from '../../hooks/useInvestorReadOnlySession';
import { useTranslation } from '../../i18n/useTranslation';
import { subscribeActiveBrokerSession } from '../../state/activeBrokerSession';
import { useIsDarkTheme } from '../../state/themeMode';
import { FastPressable } from '../../ui/components/FastPressable';
import { Screen } from '../../ui/components/Screen';
import { OVERLAY_MODAL_PROPS } from '../../ui/overlayModalProps';
import { MAX_FONT_SIZE_MULTIPLIER } from '../../ui/theme/typography';
import { prepareBugReportAttachment, releaseBugReportAttachment } from './bugReportAttachments';
import { createBugReportSubmissionGate } from './bugReportDraftState';
import {
  bugReportFilePickerErrorMessage,
  consumePendingBugReportMedia,
  pickBugReportFiles,
  pickBugReportMedia,
  type PickedBugReportAsset,
} from './bugReportFilePicker';
import {
  bugReportDraftScope,
  clearBugReportDraft,
  enrichBugReportContextWithDeviceModel,
  readBugReportDraft,
  registerBugReportCloseGuard,
  saveBugReportDraft,
  takeBugReportContext,
} from './bugReportRuntime';
import { makeBugReportStyles } from './BugReportScreen.styles';

type Props = Readonly<{ active?: boolean; inModal?: boolean; insetsTop: number; insetsBottom: number; onClose: () => void }>;

const subscribeSession = (notify: () => void) => subscribeActiveBrokerSession(() => notify());

// Short-lived per-session cache for broker bug-report options so reopening
// Report a Bug renders ready immediately with zero vertical layout shift.
const BUG_REPORT_OPTIONS_CACHE_TTL_MS = 5 * 60 * 1000;
// Keep native TextInputs & async device-model enrichment strictly past the ~250ms OS push
// animation so opening "Report a Bug" from Settings glides smoothly on Android and iOS.
const BUG_REPORT_INTERACTIVE_DEFER_MS = 260;
const bugReportOptionsCache = new Map<string, { options: BugReportOptions; cachedAt: number }>();

const readCachedBugReportOptions = (scope: string): BugReportOptions | undefined => {
  if (!scope || scope === 'signed-out') return undefined;
  const entry = bugReportOptionsCache.get(scope);
  if (!entry) return undefined;
  if (Date.now() - entry.cachedAt > BUG_REPORT_OPTIONS_CACHE_TTL_MS) {
    bugReportOptionsCache.delete(scope);
    return undefined;
  }
  return entry.options;
};

const emptyDraft = (): BugReportDraft => ({ title: '', description: '', category: '', severity: '', attachments: [] });

// Picks the backend-required default category (Category is hidden from the UI).
const defaultCategory = (categories: readonly BugReportOption[]) =>
  categories.find((v) => v.value === 'other')?.value ?? categories[0]?.value ?? '';

// Picks the backend-required default severity (Severity is hidden from the UI).
const defaultSeverity = (severities: readonly BugReportOption[]) =>
  severities.find((v) => v.value === 'medium')?.value ?? severities[0]?.value ?? '';

// Strips deprecated legacy fields from older saved drafts before editing or submitting.
const visibleDraft = (draft: BugReportDraft): BugReportDraft => ({
  ...draft,
  stepsToReproduce: undefined,
  expectedBehavior: undefined,
  actualBehavior: undefined,
  occurredAt: undefined,
});

const hasContent = (draft: BugReportDraft) =>
  !!(draft.title || draft.description || draft.attachments?.length);

// Formats attachment sizes cleanly (B / KB / MB) so small log files never read "0.00 MiB".
const formatAttachmentSize = (bytes: number): string => {
  if (!Number.isFinite(bytes) || bytes < 1024) {
    return `${Math.max(0, Math.round(bytes || 0))} B`;
  }
  if (bytes < 1_048_576) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${(bytes / 1_048_576).toFixed(2)} MB`;
};

// Main Report a Bug screen component supporting draft persistence, attachment
// review previews, upload progress, and receipt confirmation.
export function BugReportScreen({ active = true, inModal = false, insetsTop, insetsBottom, onClose }: Props) {
  const { t } = useTranslation();
  const dark = useIsDarkTheme({ active });
  const styles = useMemo(() => makeBugReportStyles(dark), [dark]);
  const safeInsets = useSafeAreaInsets();
  const router = useRouter();
  const navigation = useNavigation();
  const pathname = usePathname();
  const sessionScope = useSyncExternalStore(subscribeSession, bugReportDraftScope, bugReportDraftScope);
  const scopeRef = useRef(sessionScope);

  const initialCachedOptions = readCachedBugReportOptions(sessionScope);
  const [draft, setDraft] = useState<BugReportDraft>(() => {
    const base = visibleDraft(readBugReportDraft(sessionScope) ?? { ...emptyDraft(), context: takeBugReportContext(pathname) });
    if (!initialCachedOptions) return base;
    return {
      ...base,
      category: base.category || defaultCategory(initialCachedOptions.categories),
      severity: base.severity || defaultSeverity(initialCachedOptions.severities),
    };
  });
  const [options, setOptions] = useState<BugReportOptions | undefined>(() => initialCachedOptions);
  const [optionsLoading, setOptionsLoading] = useState(() => sessionScope !== 'signed-out' && !initialCachedOptions);
  const [optionsFailure, setOptionsFailure] = useState<BugReportError>();
  const [optionsAttempt, setOptionsAttempt] = useState(0);
  const [errors, setErrors] = useState<BugReportValidationErrors>({});
  const [failure, setFailure] = useState<BugReportError>();
  const [submitting, setSubmitting] = useState(false);
  const [picking, setPicking] = useState(false);
  const [pickingSource, setPickingSource] = useState<'media' | 'files' | null>(null);
  const [progress, setProgress] = useState(0);
  const [receipt, setReceipt] = useState<BugReportSubmission>();
  const [failedNames, setFailedNames] = useState<string[]>([]);
  const [preview, setPreview] = useState<number>();
  const [loginPromptVisible, setLoginPromptVisible] = useState(false);
  const [focusedField, setFocusedField] = useState<'title' | 'description' | null>(null);
  const [copiedId, setCopiedId] = useState(false);
  const [inputsReady, setInputsReady] = useState(Platform.OS !== 'android' && Platform.OS !== 'ios');
  const fieldInputRefs = useRef<Partial<Record<'title' | 'description', TextInput | null>>>({});
  const pendingFocusFieldRef = useRef<'title' | 'description' | null>(null);
  const investor = useInvestorReadOnlySession();
  const [serverReadOnly, setServerReadOnly] = useState(false);

  const promoteInputAndFocus = useCallback((fieldKey: 'title' | 'description') => {
    if (submitting || picking) return;
    pendingFocusFieldRef.current = fieldKey;
    if (!inputsReady) {
      setInputsReady(true);
    } else {
      fieldInputRefs.current[fieldKey]?.focus();
    }
  }, [inputsReady, picking, submitting]);

  useEffect(() => {
    if (inputsReady) return undefined;
    const timer = setTimeout(() => {
      setInputsReady(true);
    }, BUG_REPORT_INTERACTIVE_DEFER_MS);
    return () => clearTimeout(timer);
  }, [inputsReady]);

  useEffect(() => {
    if (!inputsReady) return undefined;
    const target = pendingFocusFieldRef.current;
    if (!target) return undefined;
    pendingFocusFieldRef.current = null;
    const timer = setTimeout(() => {
      if (AppState.currentState === 'active') {
        fieldInputRefs.current[target]?.focus();
      }
    }, 0);
    return () => clearTimeout(timer);
  }, [inputsReady]);

  const busyRef = useRef(createBugReportSubmissionGate());
  const confirmationRef = useRef(false);
  const uploadRef = useRef<AbortController | undefined>(undefined);
  const leavingRef = useRef(false);
  const scrollRef = useRef<ScrollView>(null);
  const mountedRef = useRef(true);
  const pickingRef = useRef(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latestDraftRef = useRef(draft);
  latestDraftRef.current = draft;
  const previewOpenRef = useRef(false);
  previewOpenRef.current = preview !== undefined && Boolean((draft.attachments ?? [])[preview]);
  const loginPromptOpenRef = useRef(false);
  loginPromptOpenRef.current = loginPromptVisible;

  const blocked =
    submitting
    || picking
    || optionsLoading
    || !options?.enabled
    || investor
    || serverReadOnly
    || sessionScope === 'signed-out'
    || sessionScope !== scopeRef.current;

  const hasValidTitle = [...(draft.title ?? '').trim()].length >= 3;
  const hasValidDescription = [...(draft.description ?? '').trim()].length >= 3;
  const isSignedOut = sessionScope === 'signed-out' || optionsFailure?.kind === 'unauthorized';
  const canSubmit = !blocked && hasValidTitle && hasValidDescription;
  const canPressSubmit = canSubmit || (isSignedOut && !submitting && !picking && hasValidTitle && hasValidDescription);

  const updateDraft = useCallback((patch: Partial<BugReportDraft>) => {
    setDraft((current) => {
      const next = visibleDraft({ ...current, ...patch });
      saveBugReportDraft(scopeRef.current, next);
      return next;
    });
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      uploadRef.current?.abort();
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  // Swap persisted draft if the active broker/account changes while open,
  // and clear draft + attachment state cleanly when the session logs out.
  useEffect(() => {
    if (sessionScope === scopeRef.current) return;
    if (sessionScope === 'signed-out') {
      const previousScope = scopeRef.current;
      clearBugReportDraft(previousScope);
      latestDraftRef.current.attachments?.forEach(releaseBugReportAttachment);
      bugReportOptionsCache.clear();
      uploadRef.current?.abort();
      scopeRef.current = 'signed-out';
      setDraft(emptyDraft());
      setOptions(undefined);
      setOptionsLoading(false);
      setOptionsFailure(undefined);
      setReceipt(undefined);
      setFailure(undefined);
      setErrors({});
      setFailedNames([]);
      setServerReadOnly(false);
      setPreview(undefined);
      setLoginPromptVisible(false);
      setCopiedId(false);
      return;
    }
    if (scopeRef.current !== 'signed-out') {
      saveBugReportDraft(scopeRef.current, latestDraftRef.current);
    }
    scopeRef.current = sessionScope;
    setDraft(visibleDraft(readBugReportDraft(sessionScope) ?? { ...emptyDraft(), context: takeBugReportContext(pathname) }));
    setReceipt(undefined);
    setFailure(undefined);
    setErrors({});
    setFailedNames([]);
    setServerReadOnly(false);
    setPreview(undefined);
    setLoginPromptVisible(false);
    setCopiedId(false);
  }, [sessionScope, pathname]);

  // Upgrade diagnostic context with resolved hardware device model / OTA version
  // strictly after the OS push transition settles so Frame 0 never stalls.
  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    const runEnrich = () => {
      if (cancelled) return;
      void enrichBugReportContextWithDeviceModel(latestDraftRef.current.context)
        .then((enriched) => {
          if (cancelled || !mountedRef.current || !enriched) return;
          setDraft((current) => {
            const prev = current.context;
            if (
              prev?.os === enriched.os &&
              prev?.app_version === enriched.app_version
            ) {
              return current;
            }
            const next = visibleDraft({
              ...current,
              context: { ...prev, ...enriched },
            });
            if (hasContent(next)) {
              saveBugReportDraft(scopeRef.current, next);
            }
            return next;
          });
        })
        .catch(() => undefined);
    };
    const deferMs = Platform.OS === 'ios' || Platform.OS === 'android' ? BUG_REPORT_INTERACTIVE_DEFER_MS : 0;
    const timer = deferMs > 0 ? setTimeout(runEnrich, deferMs) : null;
    if (timer === null) {
      runEnrich();
    }
    return () => {
      cancelled = true;
      if (timer !== null) clearTimeout(timer);
    };
  }, [active, sessionScope]);

  // Fetch broker-specific categories, default severity, and attachment limits.
  // Defer initial mount fetches past the native push transition on iOS/Android
  // so opening "Report a Bug" from Settings never stalls mid-slide (cached
  // options still paint immediately on Frame 0, and manual retries run at 0ms).
  useEffect(() => {
    if (!active || sessionScope === 'signed-out') return;
    const controller = new AbortController();
    const requestScope = sessionScope;
    const cached = optionsAttempt === 0 ? readCachedBugReportOptions(requestScope) : undefined;
    if (cached) {
      setOptions(cached);
      setOptionsLoading(false);
      setOptionsFailure(undefined);
    } else {
      setOptions(undefined);
      setOptionsLoading(true);
      setOptionsFailure(undefined);
    }

    const startFetch = () => {
      if (controller.signal.aborted) return;
      void loadBugReportOptions(undefined, { signal: controller.signal })
        .then((loaded) => {
          if (controller.signal.aborted || requestScope !== bugReportDraftScope()) return;
          if (requestScope && requestScope !== 'signed-out') {
            bugReportOptionsCache.set(requestScope, { options: loaded, cachedAt: Date.now() });
          }
          setOptions(loaded);
          setOptionsFailure(undefined);
          updateDraft({
            category: defaultCategory(loaded.categories),
            severity: defaultSeverity(loaded.severities),
          });
        })
        .catch((error) => {
          if (!controller.signal.aborted && !cached) {
            setOptionsFailure(
              error instanceof BugReportError
                ? error
                : new BugReportError('server', 'The report options could not be loaded. Please retry.'),
            );
          }
        })
        .finally(() => {
          if (!controller.signal.aborted) setOptionsLoading(false);
        });
    };

    const deferMs = optionsAttempt === 0 && (Platform.OS === 'ios' || Platform.OS === 'android') ? 260 : 0;
    const timer = deferMs > 0 ? setTimeout(startFetch, deferMs) : null;
    if (timer === null) {
      startFetch();
    }

    return () => {
      if (timer !== null) clearTimeout(timer);
      controller.abort();
    };
  }, [active, optionsAttempt, sessionScope, updateDraft]);

  const discardAndClose = useCallback((close: () => void) => {
    clearBugReportDraft(scopeRef.current);
    latestDraftRef.current.attachments?.forEach(releaseBugReportAttachment);
    leavingRef.current = true;
    close();
  }, []);

  const resetDraftInPlace = useCallback(() => {
    if (submitting || picking) return;
    Alert.alert(
      t('Discard report draft?'),
      t('Your text and selected attachments will be removed.'),
      [
        { text: t('Keep draft'), style: 'cancel' },
        {
          text: t('Discard'),
          style: 'destructive',
          onPress: () => {
            clearBugReportDraft(scopeRef.current);
            latestDraftRef.current.attachments?.forEach(releaseBugReportAttachment);
            setDraft({
              ...emptyDraft(),
              category: options ? defaultCategory(options.categories) : '',
              severity: options ? defaultSeverity(options.severities) : '',
              context: latestDraftRef.current.context,
            });
            setErrors({});
            setFailure(undefined);
            setPreview(undefined);
          },
        },
      ],
    );
  }, [options, picking, submitting, t]);

  const requestClose = useCallback((close = onClose) => {
    if (busyRef.current.isBusy()) {
      Alert.alert(t('Sending report'), t('Cancel the upload? Acceptance may be uncertain.'), [
        { text: t('Keep sending'), style: 'cancel' },
        { text: t('Cancel upload'), onPress: () => uploadRef.current?.abort() },
      ]);
      return;
    }

    if (picking) return;
    if (!receipt && hasContent(latestDraftRef.current)) {
      Alert.alert(t('Discard report draft?'), t('Your text and selected attachments will be removed.'), [
        { text: t('Keep draft'), style: 'cancel' },
        { text: t('Discard'), style: 'destructive', onPress: () => discardAndClose(close) },
      ]);
      return;
    }

    leavingRef.current = true;
    close();
  }, [discardAndClose, onClose, picking, receipt, t]);

  useEffect(() => {
    if (!active) return;
    const handleCloseRequest = () => {
      if (loginPromptOpenRef.current) {
        setLoginPromptVisible(false);
        return;
      }
      if (previewOpenRef.current) {
        setPreview(undefined);
        return;
      }
      requestClose();
    };
    const unregister = registerBugReportCloseGuard(handleCloseRequest);
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      if (loginPromptOpenRef.current) {
        setLoginPromptVisible(false);
        return true;
      }
      if (previewOpenRef.current) {
        setPreview(undefined);
        return true;
      }
      requestClose();
      return true;
    });

    return () => {
      unregister();
      subscription.remove();
    };
  }, [active, requestClose]);

  useEffect(
    () =>
      (navigation as any).addListener('beforeRemove', (event: any) => {
        if (!active || leavingRef.current) return;
        event.preventDefault();
        requestClose(() => navigation.dispatch(event.data.action));
      }),
    [active, navigation, requestClose],
  );

  useEffect(
    () =>
      navigation.addListener('focus', () => {
        leavingRef.current = false;
      }),
    [navigation],
  );

  const signIn = useCallback(() => {
    setLoginPromptVisible(false);
    saveBugReportDraft(scopeRef.current, latestDraftRef.current);
    leavingRef.current = true;
    router.push('/login');
  }, [router]);

  const openLoginPrompt = useCallback(() => {
    Keyboard.dismiss();
    setLoginPromptVisible(true);
  }, []);

  const closeLoginPrompt = useCallback(() => {
    setLoginPromptVisible(false);
  }, []);

  // Safe client fallback limits so screenshot attachment is immediately usable while
  // `/bug-reports/options` resolves, while still honoring an explicit broker `enabled: false`.
  const effectiveAttachmentOptions = useMemo<BugReportOptions>(() => options ?? {
    categories: [{ value: 'other', label: 'Other' }],
    severities: [{ value: 'medium', label: 'Medium' }],
    enabled: true,
    maxAttachments: BUG_REPORT_MAX_ATTACHMENTS,
    maxFileBytes: BUG_REPORT_MAX_ATTACHMENT_BYTES,
  }, [options]);

  const addAssets = useCallback(async (assets: PickedBugReportAsset[]) => {
    if (options?.enabled === false) return;
    const attachmentOptions = effectiveAttachmentOptions;
    const startScope = scopeRef.current;
    const currentDraft = latestDraftRef.current;
    const prepared: BugReportAttachment[] = [];
    try {
      if ((currentDraft.attachments?.length ?? 0) + assets.length > attachmentOptions.maxAttachments) {
        throw new BugReportError('validation', `Choose no more than ${attachmentOptions.maxAttachments} attachments.`);
      }
      for (const asset of assets) prepared.push(await prepareBugReportAttachment(asset, attachmentOptions));
      const next = [...(currentDraft.attachments ?? []), ...prepared];

      const error = validateBugReport(
        {
          ...currentDraft,
          category: currentDraft.category || defaultCategory(attachmentOptions.categories),
          severity: currentDraft.severity || defaultSeverity(attachmentOptions.severities),
          attachments: next.map((file) => ({ ...file, reviewed: true })),
        },
        attachmentOptions,
      ).attachments;
      if (error) throw new BugReportError('validation', error);
      if (!mountedRef.current || scopeRef.current !== startScope) {
        prepared.forEach(releaseBugReportAttachment);
        return;
      }
      updateDraft({ attachments: next });
      setErrors((current) => ({ ...current, attachments: undefined }));
      if (prepared.length) setPreview(next.length - prepared.length);
    } catch (error) {
      prepared.forEach(releaseBugReportAttachment);
      if (mountedRef.current) {
        Alert.alert(
          t('Attachment not added'),
          t(error instanceof BugReportError ? error.message : 'The file could not be read. Try another file.'),
        );
      }
    }
  }, [effectiveAttachmentOptions, options?.enabled, t, updateDraft]);

  // Recover selected screenshots if Android killed MainActivity on a low-RAM device while the photo gallery was open.
  useEffect(() => {
    if (!active || Platform.OS !== 'android' || sessionScope === 'signed-out' || options?.enabled === false) {
      return;
    }
    let cancelled = false;
    void consumePendingBugReportMedia().then((pendingAssets) => {
      if (cancelled || !mountedRef.current || pendingAssets.length === 0) return;
      void addAssets(pendingAssets);
    });
    return () => {
      cancelled = true;
    };
  }, [active, addAssets, options?.enabled, sessionScope]);

  const chooseMedia = async () => {
    if (sessionScope === 'signed-out' || optionsFailure?.kind === 'unauthorized') {
      openLoginPrompt();
      return;
    }
    if (
      pickingRef.current
      || busyRef.current.isBusy()
      || options?.enabled === false
      || investor
      || serverReadOnly
    ) {
      return;
    }
    const remainingSlots = Math.max(
      1,
      effectiveAttachmentOptions.maxAttachments - (latestDraftRef.current.attachments?.length ?? 0),
    );
    pickingRef.current = true;
    setPicking(true);
    setPickingSource('media');
    const startScope = scopeRef.current;
    try {
      Keyboard.dismiss();
      const result = await pickBugReportMedia({ remainingSlots });
      if (!result.canceled && mountedRef.current && scopeRef.current === startScope) {
        await addAssets(result.assets);
      }
    } catch (error) {
      if (mountedRef.current) {
        Alert.alert(t('Could not open photos'), t(bugReportFilePickerErrorMessage(error)));
      }
    } finally {
      pickingRef.current = false;
      if (mountedRef.current) {
        setPicking(false);
        setPickingSource(null);
      }
    }
  };

  const chooseFiles = async () => {
    if (sessionScope === 'signed-out' || optionsFailure?.kind === 'unauthorized') {
      openLoginPrompt();
      return;
    }
    if (
      pickingRef.current
      || busyRef.current.isBusy()
      || options?.enabled === false
      || investor
      || serverReadOnly
    ) {
      return;
    }
    pickingRef.current = true;
    setPicking(true);
    setPickingSource('files');
    const startScope = scopeRef.current;
    try {
      Keyboard.dismiss();
      const result = await pickBugReportFiles();
      if (!result.canceled && mountedRef.current && scopeRef.current === startScope) {
        await addAssets(
          result.assets.map((asset) => ({
            uri: asset.uri,
            name: asset.name,
            size: typeof asset.size === 'number' && asset.size > 0 ? asset.size : undefined,
            mimeType: typeof asset.mimeType === 'string' ? asset.mimeType : undefined,
            ownedCache: Platform.OS !== 'web' && typeof asset.uri === 'string' && asset.uri.startsWith('file://'),
            file: asset.file,
          })),
        );
      }
    } catch (error) {
      if (mountedRef.current) {
        Alert.alert(t('Could not open files'), t(bugReportFilePickerErrorMessage(error)));
      }
    } finally {
      pickingRef.current = false;
      if (mountedRef.current) {
        setPicking(false);
        setPickingSource(null);
      }
    }
  };

  const submit = async () => {
    if (busyRef.current.isBusy() || pickingRef.current || !canSubmit || !options) return;
    const snapshot = visibleDraft({
      ...latestDraftRef.current,
      category: defaultCategory(options.categories),
      severity: defaultSeverity(options.severities),
    });
    const requestScope = scopeRef.current;
    const nextErrors = validateBugReport(snapshot, options);
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length) {
      Keyboard.dismiss();
      scrollRef.current?.scrollTo({ y: 0, animated: true });
      return;
    }

    await busyRef.current.run(async () => {
      setSubmitting(true);
      setProgress(0);
      setFailure(undefined);
      const controller = new AbortController();
      uploadRef.current = controller;
      try {
        const network = await NetInfo.fetch().catch(() => null);
        if (controller.signal.aborted) return;
        if (network && (network.isConnected === false || network.isInternetReachable === false)) {
          throw new BugReportError('offline', 'You are offline. Reconnect before sending.');
        }
        if (requestScope !== bugReportDraftScope()) {
          throw new BugReportError('unauthorized', 'The active session changed. Your draft is saved.');
        }
        const enrichedContext = await enrichBugReportContextWithDeviceModel(snapshot.context, {
          timeoutMs: 600,
        }).catch(() => snapshot.context);
        if (controller.signal.aborted) return;
        const submissionDraft =
          enrichedContext && enrichedContext !== snapshot.context
            ? { ...snapshot, context: enrichedContext }
            : snapshot;
        const result = await submitBugReport(submissionDraft, {
          formOptions: options,
          signal: controller.signal,
          onUploadProgress: setProgress,
        });

        clearBugReportDraft(requestScope);
        snapshot.attachments?.forEach(releaseBugReportAttachment);
        if (!mountedRef.current || requestScope !== scopeRef.current) return;
        setFailedNames(
          result.failedAttachments.map((ordinal) => `${ordinal}. ${snapshot.attachments?.[ordinal - 1]?.name ?? ''}`),
        );
        setReceipt(result);
        setDraft(emptyDraft());
      } catch (error) {
        if (!mountedRef.current || requestScope !== scopeRef.current) return;
        const problem =
          error instanceof BugReportError
            ? error
            : new BugReportError('uncertain', 'Acceptance could not be confirmed. Retrying could create a duplicate.');
        setFailure(problem);
        if (problem.kind === 'read-only') setServerReadOnly(true);
        if (problem.kind === 'disabled') {
          setOptions((current) => (current ? { ...current, enabled: false } : current));
        }
      } finally {
        uploadRef.current = undefined;
        if (mountedRef.current) setSubmitting(false);
      }
    });
  };

  const confirmSubmit = () => {
    if (isSignedOut && !submitting && !picking && hasValidTitle && hasValidDescription) {
      openLoginPrompt();
      return;
    }
    if (busyRef.current.isBusy() || !canSubmit || confirmationRef.current) return;
    if (failure?.kind !== 'uncertain') {
      void submit();
      return;
    }
    confirmationRef.current = true;
    Alert.alert(
      t('Retry this report?'),
      t('The previous report may already exist. Retrying could create a duplicate.'),
      [
        {
          text: t('Keep draft'),
          style: 'cancel',
          onPress: () => {
            confirmationRef.current = false;
          },
        },
        {
          text: t('Retry anyway'),
          onPress: () => {
            confirmationRef.current = false;
            void submit();
          },
        },
      ],
      {
        cancelable: true,
        onDismiss: () => {
          confirmationRef.current = false;
        },
      },
    );
  };

  const handleCopyReportId = useCallback((reportId: string) => {
    void import('expo-clipboard')
      .then((Clipboard) => Clipboard.setStringAsync(reportId))
      .then(() => {
        if (!mountedRef.current) return;
        setCopiedId(true);
        if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
        copyTimerRef.current = setTimeout(() => {
          copyTimerRef.current = null;
          if (mountedRef.current) setCopiedId(false);
        }, 2000);
      })
      .catch(() => Alert.alert(t('Copy report ID'), t('Select the report ID to copy it.')));
  }, [t]);

  const textField = (
    key: 'title' | 'description',
    label: string,
    placeholder: string,
    limit: number,
    multiline = false,
    isLast = false,
  ) => {
    const currentValue = draft[key] ?? '';
    const usedBytes = utf8Bytes(currentValue);
    const ratio = usedBytes / limit;
    const isFocused = focusedField === key;
    const hasError = !!errors[key];
    const showCounter = ratio >= 0.75 || hasError;

    return (
      <View style={[styles.field, isLast && styles.fieldLast]}>
        <View style={styles.fieldLabelRow}>
          <Text
            style={[styles.label, isFocused && styles.labelFocused]}
            maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
          >
            {t(label)}
          </Text>
          {showCounter ? (
            <Text
              style={[
                styles.fieldCounter,
                ratio >= 1 ? styles.fieldCounterAtLimit : ratio >= 0.85 ? styles.fieldCounterNearLimit : null,
              ]}
              maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.tabular}
            >
              {usedBytes}/{limit}
            </Text>
          ) : null}
        </View>
        {!inputsReady ? (
          <FastPressable
            accessibilityRole="button"
            accessibilityLabel={t(label)}
            disabled={submitting || picking}
            unstable_pressDelay={0}
            onPress={() => promoteInputAndFocus(key)}
            style={[
              styles.input,
              multiline && styles.multiline,
              !multiline && hasError && styles.inputError,
              !multiline && { justifyContent: 'center' },
            ]}
          >
            <Text
              numberOfLines={multiline ? 5 : 1}
              style={{
                color: currentValue ? styles.input.color : styles.placeholder.color,
                fontSize: styles.input.fontSize,
                fontWeight: styles.input.fontWeight,
                lineHeight: styles.input.lineHeight,
              }}
            >
              {currentValue || t(placeholder)}
            </Text>
          </FastPressable>
        ) : (
          <TextInput
            ref={(node) => { fieldInputRefs.current[key] = node; }}
            accessibilityLabel={t(label)}
            value={currentValue}
            editable={!submitting && !picking}
            placeholder={t(placeholder)}
            placeholderTextColor={styles.placeholder.color}
            underlineColorAndroid="transparent"
            style={[
              styles.input,
              multiline && styles.multiline,
              !multiline && isFocused && styles.inputFocused,
              !multiline && hasError && styles.inputError,
            ]}
            multiline={multiline}
            textAlignVertical={multiline ? 'top' : 'center'}
            onFocus={() => setFocusedField(key)}
            onBlur={() => setFocusedField((current) => (current === key ? null : current))}
            onChangeText={(value) => {
              updateDraft({ [key]: truncateUtf8(value, limit) });
              setErrors((current) => ({ ...current, [key]: undefined }));
            }}
          />
        )}
        {hasError ? (
          <View style={styles.errorInlineRow}>
            <Ionicons name="alert-circle-outline" size={14} color={styles.error.color} />
            <Text style={styles.error}>{t(errors[key]!)}</Text>
          </View>
        ) : null}
      </View>
    );
  };

  const files = draft.attachments ?? [];
  const maxAttachments = options?.maxAttachments ?? BUG_REPORT_MAX_ATTACHMENTS;
  const maxFileMb = BUG_REPORT_MAX_ATTACHMENT_MB;
  const previewFile = preview === undefined ? undefined : files[preview];
  const canClearDraft = !receipt && !submitting && !picking && hasContent(draft);
  const attachDisabled =
    !isSignedOut
    && (
      options?.enabled === false
      || investor
      || serverReadOnly
      || submitting
      || picking
      || files.length >= maxAttachments
    );
  const keyboardAvoidEnabled = inModal || Platform.OS === 'ios';
  const previewTopPadding = Math.max(insetsTop, safeInsets.top, 0) + 6;
  const previewBottomPadding = Math.max(insetsBottom, safeInsets.bottom, 14);
  const loginPromptCard = loginPromptVisible ? (
    <View
      style={[
        styles.loginModalBackdrop,
        {
          paddingLeft: Math.max(20, safeInsets.left + 16),
          paddingRight: Math.max(20, safeInsets.right + 16),
          paddingTop: Math.max(20, safeInsets.top + 12),
          paddingBottom: Math.max(20, safeInsets.bottom + 12),
        },
      ]}
    >
      <FastPressable
        style={StyleSheet.absoluteFillObject}
        onPress={closeLoginPrompt}
        accessibilityRole="button"
        accessibilityLabel={t('Close')}
      />
      <View
        testID="bug-report-login-popup"
        accessibilityViewIsModal
        style={styles.loginModalCard}
      >
        <View style={styles.loginModalIconBadge}>
          <Ionicons name="lock-closed-outline" size={21} color={styles.accentGlyph.color} />
        </View>
        <Text
          style={styles.loginModalTitle}
          maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}
        >
          {t('Login required')}
        </Text>
        <Text
          style={styles.loginModalMessage}
          maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.body}
        >
          {t('Please log in to attach screenshots or videos and send a bug report.')}
        </Text>
        <View style={styles.loginModalActions}>
          <FastPressable
            onPress={closeLoginPrompt}
            style={({ pressed }) => [
              styles.loginModalSecondaryBtn,
              pressed && styles.loginModalSecondaryBtnPressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel={t('Not now')}
          >
            <Text
              style={styles.loginModalSecondaryText}
              maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.button}
            >
              {t('Not now')}
            </Text>
          </FastPressable>
          <FastPressable
            onPress={signIn}
            style={({ pressed }) => [
              styles.loginModalPrimaryBtn,
              pressed && styles.sendPressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel={t('Log In')}
          >
            <Text
              style={styles.loginModalPrimaryText}
              maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.button}
            >
              {t('Log In')}
            </Text>
          </FastPressable>
        </View>
      </View>
    </View>
  ) : null;
  const previewBody = previewFile ? (
    <>
      <View style={styles.header}>
        <View style={styles.headerSpacer} />
        <Text style={styles.headerTitle} numberOfLines={1} ellipsizeMode="middle">
          {previewFile.name}
        </Text>
        <FastPressable
          onPress={() => setPreview(undefined)}
          style={({ pressed }) => [styles.back, pressed && styles.backPressed]}
          accessibilityRole="button"
          accessibilityLabel={t('Close preview')}
        >
          <Ionicons name="close" size={22} color={styles.headerTitle.color} />
        </FastPressable>
      </View>

      <View style={styles.previewPrivacyBanner}>
        <Ionicons name="shield-outline" size={18} color={styles.warning.color} />
        <Text style={styles.noticeBannerText}>
          {t('Check the complete file for sensitive information. Remove it if you cannot safely share it.')}
        </Text>
      </View>

      <View style={styles.previewMediaWrap}>
        {previewFile.mimeType === 'text/plain' ? (
          <ScrollView
            style={styles.flex}
            contentContainerStyle={styles.previewTextContent}
            keyboardShouldPersistTaps="always"
            canCancelContentTouches={Platform.OS === 'ios'}
          >
            <Text selectable style={styles.previewCodeText}>
              {previewFile.textPreview}
            </Text>
          </ScrollView>
        ) : previewFile.mimeType.startsWith('video/') || previewFile.mimeType === 'application/pdf' ? (
          <View style={styles.previewVideoCard}>
            <View style={styles.previewVideoBadge}>
              <Ionicons
                name={previewFile.mimeType === 'application/pdf' ? 'document-text-outline' : 'videocam-outline'}
                size={30}
                color={styles.accentGlyph.color}
              />
            </View>
            <Text style={styles.previewVideoName} numberOfLines={2} ellipsizeMode="middle">
              {previewFile.name}
            </Text>
            <Text style={styles.previewVideoMeta}>
              {previewFile.mimeType === 'application/pdf' ? 'PDF Document' : 'MP4 Video'} ({formatAttachmentSize(previewFile.size)})
            </Text>
            <Text style={styles.previewVideoHint}>
              {t('Make sure this file does not show passwords, private keys, or sensitive account details.')}
            </Text>
          </View>
        ) : (
          <Image
            source={{ uri: previewFile.uri }}
            resizeMode="contain"
            style={styles.flex}
            accessibilityLabel={t('Attachment preview')}
          />
        )}
      </View>

      <View style={[styles.previewActions, { paddingBottom: previewBottomPadding }]}>
        <FastPressable
          style={({ pressed }) => [styles.send, styles.sendEnabled, pressed && styles.sendPressed]}
          onPress={() => {
            updateDraft({
              attachments: files.map((file, i) => (i === preview ? { ...file, reviewed: true } : file)),
            });
            setPreview(undefined);
            setErrors((current) => ({ ...current, attachments: undefined }));
          }}
          accessibilityRole="button"
        >
          <Ionicons name="checkmark-circle-outline" size={19} color="#FFFFFF" />
          <Text style={styles.sendText}>{t('Reviewed, safe to attach')}</Text>
        </FastPressable>

        <FastPressable
          style={styles.removeActionBtn}
          onPress={() => {
            releaseBugReportAttachment(previewFile);
            updateDraft({ attachments: files.filter((_, i) => i !== preview) });
            setPreview(undefined);
          }}
          accessibilityRole="button"
        >
          <Ionicons name="trash-outline" size={18} color={styles.error.color} />
          <Text style={styles.removeActionText}>{t('Remove attachment')}</Text>
        </FastPressable>
      </View>
    </>
  ) : null;

  return (
    <Screen noBottomInset style={styles.screen}>
      {/* Top navigation header with platform-native Back icon and centered title */}
      <View
        style={[
          styles.header,
          {
            paddingTop: insetsTop + 6,
            paddingLeft: 12 + safeInsets.left,
            paddingRight: 12 + safeInsets.right,
          },
        ]}
      >
        <View style={styles.headerSideSlot}>
          <FastPressable
            onPress={() => requestClose()}
            activateOnPressIn
            unstable_pressDelay={0}
            hitSlop={8}
            style={({ pressed }) => [styles.back, pressed && styles.backPressed]}
            accessibilityRole="button"
            accessibilityLabel={t('Go back')}
          >
            <Ionicons
              name={Platform.OS === 'ios' ? 'chevron-back' : 'arrow-back'}
              size={Platform.OS === 'ios' ? 25 : 22}
              color={styles.headerTitle.color}
            />
          </FastPressable>
        </View>

        <Text style={styles.headerTitle} numberOfLines={1}>
          {t('Report a Bug')}
        </Text>

        <View style={styles.headerSideSlotRight}>
          {canClearDraft ? (
            <FastPressable
              onPress={resetDraftInPlace}
              hitSlop={6}
              style={({ pressed }) => [styles.headerClearBtn, pressed && styles.backPressed]}
              accessibilityRole="button"
              accessibilityLabel={t('Discard')}
            >
              <Text style={styles.headerClearText}>{t('Clear')}</Text>
            </FastPressable>
          ) : null}
        </View>
      </View>

      {/* Post-submission confirmation receipt OR editable bug report form */}
      {receipt ? (
        <ScrollView
          contentContainerStyle={[styles.successContent, { paddingBottom: Math.max(insetsBottom, 32) }]}
          keyboardShouldPersistTaps="always"
          canCancelContentTouches={Platform.OS === 'ios'}
        >
          <View style={styles.successCard}>
            <View style={styles.successHalo}>
              <View style={styles.successIcon}>
                <Ionicons name="checkmark" size={30} color="#FFFFFF" />
              </View>
            </View>

            <Text style={styles.successTitle}>{t('Bug report submitted')}</Text>
            <Text style={styles.successHelp}>
              {t('Thank you for reporting this issue. Keep the reference ID below for follow-up.')}
            </Text>

            <View style={styles.referenceCard}>
              <Text style={styles.metaLabel}>{t('REPORT REFERENCE')}</Text>
              <Text selectable style={styles.reportId}>
                {receipt.reportId}
              </Text>
              <FastPressable
                style={[styles.copyPill, copiedId && styles.copyPillDone]}
                onPress={() => handleCopyReportId(receipt.reportId)}
                accessibilityRole="button"
                accessibilityLabel={t('Copy report ID')}
              >
                <Ionicons
                  name={copiedId ? 'checkmark-outline' : 'copy-outline'}
                  size={16}
                  color={copiedId ? styles.positive.color : styles.accentGlyph.color}
                />
                <Text style={[styles.copyPillText, copiedId && styles.copyPillTextDone]}>
                  {t(copiedId ? 'Copied' : 'Copy')}
                </Text>
              </FastPressable>
            </View>

            {failedNames.length ? (
              <View style={styles.partialWarnBox}>
                <Text style={styles.noticeBannerText}>
                  {t('Your report was submitted, but some attachments could not be uploaded.')}
                </Text>
                <Text style={styles.help}>{failedNames.join('\n')}</Text>
              </View>
            ) : null}

            <FastPressable
              onPress={() => requestClose()}
              style={({ pressed }) => [styles.send, styles.successDoneBtn, pressed && styles.sendPressed]}
              accessibilityRole="button"
            >
              <Text style={styles.sendText}>{t('Done')}</Text>
            </FastPressable>
          </View>
        </ScrollView>
      ) : (
        <KeyboardAvoidingView
          style={styles.flex}
          behavior={keyboardAvoidEnabled ? 'padding' : undefined}
          enabled={keyboardAvoidEnabled}
        >
          <ScrollView
            ref={scrollRef}
            style={styles.flex}
            contentContainerStyle={[
              styles.content,
              {
                paddingLeft: 14 + safeInsets.left,
                paddingRight: 14 + safeInsets.right,
                paddingBottom: Math.max(insetsBottom, safeInsets.bottom, 20) + 12,
              },
            ]}
            keyboardShouldPersistTaps="always"
            canCancelContentTouches={Platform.OS === 'ios'}
            keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
            showsVerticalScrollIndicator={false}
          >
            {/* Status banners: options error, broker disabled, or investor read-only.
                Avoid inserting a transient loading banner above the composer so opening
                Report a Bug never vertically shifts once options resolve. */}
            {optionsFailure ? (
              <View style={styles.errorPanel} accessibilityLiveRegion="polite">
                <View style={styles.errorHeaderRow}>
                  <Ionicons name="alert-circle-outline" size={18} color={styles.error.color} />
                  <Text style={[styles.error, styles.flex]}>{t(optionsFailure.message)}</Text>
                </View>
                <View style={styles.errorPanelActions}>
                  <FastPressable
                    onPress={() => setOptionsAttempt((n) => n + 1)}
                    style={styles.errorActionBtn}
                    accessibilityRole="button"
                  >
                    <Ionicons name="refresh-outline" size={15} color={styles.accentGlyph.color} />
                    <Text style={styles.errorActionText}>{t('Retry options')}</Text>
                  </FastPressable>
                  {optionsFailure.kind === 'unauthorized' ? (
                    <FastPressable onPress={signIn} style={styles.errorActionBtn} accessibilityRole="button">
                      <Ionicons name="log-in-outline" size={15} color={styles.accentGlyph.color} />
                      <Text style={styles.errorActionText}>{t('Sign in')}</Text>
                    </FastPressable>
                  ) : null}
                </View>
              </View>
            ) : null}

            {options && !options.enabled ? (
              <View style={styles.noticeBanner} accessibilityLiveRegion="polite">
                <Ionicons name="information-circle-outline" size={18} color={styles.warning.color} />
                <Text style={styles.noticeBannerText}>{t('Bug reporting is unavailable for this broker.')}</Text>
              </View>
            ) : null}

            {investor || serverReadOnly ? (
              <View style={styles.noticeBanner} accessibilityLiveRegion="polite">
                <Ionicons name="lock-closed-outline" size={18} color={styles.warning.color} />
                <Text style={styles.noticeBannerText}>
                  {t('Investor sessions are read-only and cannot submit reports.')}
                </Text>
              </View>
            ) : null}

            {/* Group 1: Single cohesive flat composer surface (Title + hairline + borderless Description) */}
            <View style={styles.surfaceGroup}>
              <View style={styles.titleBlock}>
                {textField('title', 'Title', 'Short summary of the issue', 200, false, true)}
              </View>
              <View style={styles.insetRule} />
              <View style={styles.descriptionBlock}>
                {textField(
                  'description',
                  'Description',
                  'What happened, what you expected, and any steps to reproduce?',
                  8000,
                  true,
                  true,
                )}
              </View>
            </View>

            {/* Group 2: Flat native Attachments surface (zero inner double-border or dashed web box) */}
            <View style={styles.surfaceGroup}>
              <View style={styles.attachmentsHeader}>
                <Text style={styles.sectionHeadingTitle} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}>
                  {t('Attachments')}
                </Text>
                <Text style={styles.sectionCountText} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.tabular}>
                  {files.length} / {maxAttachments}
                </Text>
              </View>

              {files.length > 0 ? (
                <View style={styles.fileList}>
                  {files.map((file, index) => (
                    <View
                      key={`${file.uri}-${index}`}
                      style={[styles.file, index === files.length - 1 && styles.fileLast]}
                    >
                      {file.mimeType.startsWith('image/') ? (
                        <Image source={{ uri: file.uri }} style={styles.fileThumb} resizeMode="cover" />
                      ) : file.mimeType.startsWith('video/') ? (
                        <View style={styles.fileIconTile}>
                          <Ionicons name="videocam-outline" size={19} color={styles.accentGlyph.color} />
                        </View>
                      ) : (
                        <View style={styles.fileIconTile}>
                          <Ionicons name="document-text-outline" size={18} color={styles.accentGlyph.color} />
                        </View>
                      )}

                      <FastPressable
                        disabled={submitting || picking}
                        style={styles.fileBody}
                        onPress={() => setPreview(index)}
                        accessibilityRole="button"
                        accessibilityLabel={`${t('Preview')} ${file.name}`}
                      >
                        <Text style={styles.fileName} numberOfLines={1} ellipsizeMode="middle">
                          {file.name}
                        </Text>
                        <View style={styles.fileMetaRow}>
                          <Text style={styles.fileSize}>{formatAttachmentSize(file.size)}</Text>
                          <Text style={styles.fileMetaDot}>·</Text>
                          <Text style={file.reviewed ? styles.fileStatusOk : styles.fileStatusPending}>
                            {t(file.reviewed ? 'Reviewed' : 'Tap to review')}
                          </Text>
                        </View>
                      </FastPressable>

                      <FastPressable
                        disabled={submitting || picking}
                        onPress={() => {
                          releaseBugReportAttachment(file);
                          updateDraft({ attachments: files.filter((_, i) => i !== index) });
                        }}
                        style={({ pressed }) => [styles.removeFile, pressed && styles.backPressed]}
                        accessibilityRole="button"
                        accessibilityLabel={`${t('Remove')} ${file.name}`}
                      >
                        <Ionicons name="close" size={18} color={styles.help.color} />
                      </FastPressable>
                    </View>
                  ))}
                </View>
              ) : null}

              <View style={styles.insetRule} />

              <FastPressable
                disabled={attachDisabled}
                onPress={() => void chooseMedia()}
                style={({ pressed }) => [
                  styles.attachRow,
                  pressed && styles.attachRowPressed,
                  attachDisabled && styles.attachRowDisabled,
                ]}
                accessibilityRole="button"
                accessibilityLabel={t('Choose screenshots or video')}
              >
                <View style={styles.attachLeadTile}>
                  {picking && pickingSource === 'media' ? (
                    <ActivityIndicator size="small" color={styles.help.color} />
                  ) : (
                    <Ionicons name="images-outline" size={19} color={styles.help.color} />
                  )}
                </View>
                <View style={styles.flex}>
                  <Text style={styles.attachTitle} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}>
                    {t('Choose screenshots or video')}
                  </Text>
                  <Text style={styles.attachSubtitle} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}>
                    {files.length >= maxAttachments
                      ? t(`Maximum ${maxAttachments} attachments reached`)
                      : `${t('Photo gallery')} · PNG, JPG, MP4 (${maxFileMb} MB max)`}
                  </Text>
                </View>
                <Ionicons name="add" size={20} color={styles.help.color} />
              </FastPressable>

              <View style={styles.insetRule} />

              <FastPressable
                disabled={attachDisabled}
                onPress={() => void chooseFiles()}
                style={({ pressed }) => [
                  styles.attachRow,
                  pressed && styles.attachRowPressed,
                  attachDisabled && styles.attachRowDisabled,
                ]}
                accessibilityRole="button"
                accessibilityLabel={t('Choose PDF or files')}
              >
                <View style={styles.attachLeadTile}>
                  {picking && pickingSource === 'files' ? (
                    <ActivityIndicator size="small" color={styles.help.color} />
                  ) : (
                    <Ionicons name="document-attach-outline" size={19} color={styles.help.color} />
                  )}
                </View>
                <View style={styles.flex}>
                  <Text style={styles.attachTitle} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}>
                    {t('Choose PDF or files')}
                  </Text>
                  <Text style={styles.attachSubtitle} maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.chrome}>
                    {files.length >= maxAttachments
                      ? t(`Maximum ${maxAttachments} attachments reached`)
                      : `PNG, JPG, MP4, PDF (${maxFileMb} MB max)`}
                  </Text>
                </View>
                <Ionicons name="add" size={20} color={styles.help.color} />
              </FastPressable>

              {errors.attachments ? (
                <View style={styles.attachErrorWrap}>
                  <Ionicons name="alert-circle-outline" size={14} color={styles.error.color} />
                  <Text style={styles.error}>{t(errors.attachments)}</Text>
                </View>
              ) : null}
            </View>

            {/* Submission error banner */}
            {failure ? (
              <View style={styles.errorPanel} accessibilityLiveRegion="polite">
                <View style={styles.errorHeaderRow}>
                  <Ionicons name="alert-circle-outline" size={18} color={styles.error.color} />
                  <Text style={[styles.error, styles.flex]}>{t(failure.message)}</Text>
                </View>
                {failure.kind === 'unauthorized' ? (
                  <View style={styles.errorPanelActions}>
                    <FastPressable onPress={signIn} style={styles.errorActionBtn} accessibilityRole="button">
                      <Ionicons name="log-in-outline" size={15} color={styles.accentGlyph.color} />
                      <Text style={styles.errorActionText}>{t('Sign in')}</Text>
                    </FastPressable>
                  </View>
                ) : null}
              </View>
            ) : null}
            {/* Inline submit action directly after Attachments */}
            <View style={styles.submitSection}>
              {submitting ? (
                <View style={styles.uploadProgressCard}>
                  <View style={styles.uploadStatus}>
                    <Text style={[styles.uploadStatusText, styles.flex]}>
                      {t(progress >= 1 ? 'Waiting for receipt...' : 'Sending report')} · {Math.round(progress * 100)}%
                    </Text>
                    <FastPressable
                      onPress={() => requestClose()}
                      style={({ pressed }) => [styles.removeFile, pressed && styles.backPressed]}
                      accessibilityRole="button"
                      accessibilityLabel={t('Cancel upload')}
                    >
                      <Ionicons name="close" size={18} color={styles.help.color} />
                    </FastPressable>
                  </View>
                  <View style={styles.progress}>
                    <View style={[styles.progressFill, { width: `${Math.round(progress * 100)}%` }]} />
                  </View>
                </View>
              ) : null}

              <FastPressable
                disabled={!canPressSubmit}
                onPress={confirmSubmit}
                style={({ pressed }) => [
                  styles.send,
                  canPressSubmit ? styles.sendEnabled : styles.sendDisabled,
                  canPressSubmit && pressed && styles.sendPressed,
                ]}
                accessibilityRole="button"
                accessibilityState={{ disabled: !canPressSubmit, busy: submitting }}
              >
                {submitting ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : null}
                <Text
                  style={[styles.sendText, !canPressSubmit && styles.sendTextDisabled]}
                  maxFontSizeMultiplier={MAX_FONT_SIZE_MULTIPLIER.button}
                >
                  {t(submitting ? 'Sending report...' : failure?.kind === 'uncertain' ? 'Retry report' : 'Submit report')}
                </Text>
              </FastPressable>
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      )}

      {/* Concise login-required popup when signed-out users tap screenshot/video or file upload.
          Uses inline absolute-fill overlay when inside ShakeToReportBugHost modal to prevent
          iOS nested-Modal presentation freezes, and a crisp Modal on standalone routes/tablets. */}
      {!!loginPromptCard && active ? (
        inModal ? (
          <View
            accessibilityViewIsModal
            style={[StyleSheet.absoluteFillObject, { zIndex: 1100, elevation: 28 }]}
          >
            {loginPromptCard}
          </View>
        ) : (
          <Modal
            {...OVERLAY_MODAL_PROPS}
            visible
            transparent
            presentationStyle="overFullScreen"
            onRequestClose={closeLoginPrompt}
            animationType="fade"
          >
            {loginPromptCard}
          </Modal>
        )
      ) : null}

      {/* Full-screen attachment review popup. When already hosted inside a native Modal
          (ShakeToReportBugHost), render as an inline absolute-fill overlay to prevent iOS
          nested-Modal presentation freezes; otherwise present via a standalone Modal. */}
      {!!previewBody && active ? (
        inModal ? (
          <View
            accessibilityViewIsModal
            style={[
              StyleSheet.absoluteFillObject,
              styles.screen,
              {
                zIndex: 1000,
                elevation: 24,
                paddingTop: previewTopPadding,
                paddingLeft: safeInsets.left,
                paddingRight: safeInsets.right,
              },
            ]}
          >
            {previewBody}
          </View>
        ) : (
          <Modal
            {...OVERLAY_MODAL_PROPS}
            visible
            transparent={false}
            presentationStyle="overFullScreen"
            onRequestClose={() => setPreview(undefined)}
            animationType="none"
          >
            <View
              style={[
                styles.screen,
                {
                  paddingTop: previewTopPadding,
                  paddingLeft: safeInsets.left,
                  paddingRight: safeInsets.right,
                },
              ]}
            >
              {previewBody}
            </View>
          </Modal>
        )
      ) : null}
    </Screen>
  );
}
