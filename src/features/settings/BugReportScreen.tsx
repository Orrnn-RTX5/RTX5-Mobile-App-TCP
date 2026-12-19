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
import { prepareBugReportAttachment, releaseBugReportAttachment } from './bugReportAttachments';
import { createBugReportSubmissionGate } from './bugReportDraftState';
import { bugReportFilePickerErrorMessage, pickBugReportFiles } from './bugReportFilePicker';
import {
  bugReportDraftScope,
  clearBugReportDraft,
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
  const [optionsLoading, setOptionsLoading] = useState(() => !initialCachedOptions);
  const [optionsFailure, setOptionsFailure] = useState<BugReportError>();
  const [optionsAttempt, setOptionsAttempt] = useState(0);
  const [errors, setErrors] = useState<BugReportValidationErrors>({});
  const [failure, setFailure] = useState<BugReportError>();
  const [submitting, setSubmitting] = useState(false);
  const [picking, setPicking] = useState(false);
  const [progress, setProgress] = useState(0);
  const [receipt, setReceipt] = useState<BugReportSubmission>();
  const [failedNames, setFailedNames] = useState<string[]>([]);
  const [preview, setPreview] = useState<number>();
  const [focusedField, setFocusedField] = useState<'title' | 'description' | null>(null);
  const [copiedId, setCopiedId] = useState(false);
  const investor = useInvestorReadOnlySession();
  const [serverReadOnly, setServerReadOnly] = useState(false);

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

  const blocked =
    submitting
    || picking
    || optionsLoading
    || !options?.enabled
    || investor
    || serverReadOnly
    || sessionScope === 'signed-out'
    || sessionScope !== scopeRef.current;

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
    setCopiedId(false);
  }, [sessionScope, pathname]);

  // Fetch broker-specific categories, default severity, and attachment limits.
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

    return () => controller.abort();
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
      if (previewOpenRef.current) {
        setPreview(undefined);
        return;
      }
      requestClose();
    };
    const unregister = registerBugReportCloseGuard(handleCloseRequest);
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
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

  const signIn = () => {
    saveBugReportDraft(scopeRef.current, latestDraftRef.current);
    leavingRef.current = true;
    router.push('/login');
  };

  const addAssets = async (assets: Array<{ uri: string; name: string; file?: globalThis.File }>) => {
    if (!options) return;
    const startScope = scopeRef.current;
    const currentDraft = latestDraftRef.current;
    const prepared: BugReportAttachment[] = [];
    try {
      if ((currentDraft.attachments?.length ?? 0) + assets.length > options.maxAttachments) {
        throw new BugReportError('validation', `Choose no more than ${options.maxAttachments} attachments.`);
      }
      for (const asset of assets) prepared.push(await prepareBugReportAttachment(asset, options));
      const next = [...(currentDraft.attachments ?? []), ...prepared];

      const error = validateBugReport(
        { ...currentDraft, attachments: next.map((file) => ({ ...file, reviewed: true })) },
        options,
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
  };

  const chooseFiles = async () => {
    if (pickingRef.current || busyRef.current.isBusy() || !options?.enabled) return;
    pickingRef.current = true;
    setPicking(true);
    const startScope = scopeRef.current;
    try {
      Keyboard.dismiss();
      const result = await pickBugReportFiles();
      if (!result.canceled && mountedRef.current && scopeRef.current === startScope) {
        await addAssets(result.assets);
      }
    } catch (error) {
      if (mountedRef.current) {
        Alert.alert(t('Could not open files'), t(bugReportFilePickerErrorMessage(error)));
      }
    } finally {
      pickingRef.current = false;
      if (mountedRef.current) setPicking(false);
    }
  };

  const submit = async () => {
    if (busyRef.current.isBusy() || pickingRef.current || blocked || !options) return;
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
        const result = await submitBugReport(snapshot, {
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
    if (busyRef.current.isBusy() || blocked || confirmationRef.current) return;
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

    return (
      <View style={[styles.field, isLast && styles.fieldLast]}>
        <View style={styles.fieldLabelRow}>
          <View style={styles.fieldLabelLeft}>
            <Text style={styles.label}>{t(label)}</Text>
            <Text style={styles.requiredMark}>*</Text>
          </View>
          <Text
            style={[
              styles.fieldCounter,
              ratio >= 1 ? styles.fieldCounterAtLimit : ratio >= 0.85 ? styles.fieldCounterNearLimit : null,
            ]}
          >
            {usedBytes}/{limit}
          </Text>
        </View>
        <TextInput
          accessibilityLabel={t(label)}
          value={currentValue}
          editable={!submitting && !picking}
          placeholder={t(placeholder)}
          placeholderTextColor={styles.placeholder.color}
          style={[
            styles.input,
            multiline && styles.multiline,
            isFocused && styles.inputFocused,
            hasError && styles.inputError,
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
  const maxFileMb = options?.maxFileBytes
    ? Math.max(1, Math.round(options.maxFileBytes / 1_048_576))
    : BUG_REPORT_MAX_ATTACHMENT_MB;
  const previewFile = preview === undefined ? undefined : files[preview];
  const canClearDraft = !receipt && !submitting && !picking && hasContent(draft);
  const attachDisabled = !options?.enabled || submitting || picking || files.length >= maxAttachments;
  const keyboardAvoidEnabled = inModal || Platform.OS === 'ios';
  const previewTopPadding = Math.max(insetsTop, safeInsets.top, 0) + 6;
  const previewBottomPadding = Math.max(insetsBottom, safeInsets.bottom, 14);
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
          style={({ pressed }) => [styles.send, pressed && styles.sendPressed]}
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
            contentContainerStyle={[
              styles.content,
              {
                paddingLeft: 16 + safeInsets.left,
                paddingRight: 16 + safeInsets.right,
                paddingBottom: Math.max(insetsBottom, 24) + 12,
              },
            ]}
            keyboardShouldPersistTaps="always"
            canCancelContentTouches={Platform.OS === 'ios'}
            keyboardDismissMode="on-drag"
            showsVerticalScrollIndicator={false}
          >
            {/* Institutional summary header */}
            <View style={styles.heroCard}>
              <View style={styles.heroTopRow}>
                <View style={styles.heroIconTile}>
                  <Ionicons name="bug-outline" size={21} color={styles.accentGlyph.color} />
                </View>
                <View style={styles.flex}>
                  <Text style={styles.heroTitle}>{t('Report an issue')}</Text>
                  <Text style={styles.heroSub}>
                    {t('Describe what happened and attach screenshots or logs so our team can investigate.')}
                  </Text>
                </View>
              </View>
            </View>

            {/* Status banners: options error, broker disabled, or investor read-only.
                Avoid inserting a transient loading banner above Card 1 so opening
                Report a Bug never vertically shifts/shrinks once options resolve. */}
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

            {/* Card 1: Core Issue Details (Title and Description) */}
            <View style={styles.card}>
              <View style={styles.sectionHeading}>
                <Text style={styles.sectionOverline}>{t('Issue details')}</Text>
                <View style={styles.sectionBadge}>
                  <Text style={styles.sectionBadgeText}>{t('Required')}</Text>
                </View>
              </View>

              {textField('title', 'Title', 'Briefly describe the issue', 200)}
              {textField(
                'description',
                'Description',
                'What happened, what you expected, and any helpful steps?',
                8000,
                true,
                true,
              )}
            </View>

            {/* Card 2: Attachments (Screenshots & Log Files with Privacy Review) */}
            <View style={styles.sectionDivider}>
              <View style={styles.sectionHeading}>
                <Text style={styles.sectionOverline}>{t('Attachments')}</Text>
                <View style={styles.sectionBadge}>
                  <Text style={styles.sectionBadgeText}>
                    {t('Optional')} · {files.length}/{maxAttachments}
                  </Text>
                </View>
              </View>

              {files.length > 0 ? (
                <View style={styles.fileList}>
                  {files.map((file, index) => (
                    <View key={`${file.uri}-${index}`} style={styles.file}>
                      {file.mimeType.startsWith('image/') ? (
                        <Image source={{ uri: file.uri }} style={styles.fileThumb} resizeMode="cover" />
                      ) : (
                        <View style={styles.fileIconTile}>
                          <Ionicons name="document-text-outline" size={20} color={styles.accentGlyph.color} />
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
                          {file.reviewed ? (
                            <View style={styles.reviewPillOk}>
                              <Ionicons name="checkmark-circle" size={12} color={styles.positive.color} />
                              <Text style={styles.reviewPillOkText}>{t('Reviewed')}</Text>
                            </View>
                          ) : (
                            <View style={styles.reviewPillPending}>
                              <Ionicons name="eye-outline" size={12} color={styles.warning.color} />
                              <Text style={styles.reviewPillPendingText}>{t('Review required')}</Text>
                            </View>
                          )}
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

              <FastPressable
                disabled={attachDisabled}
                onPress={() => void chooseFiles()}
                style={({ pressed }) => [
                  styles.attachDropzone,
                  pressed && styles.attachDropzonePressed,
                  attachDisabled && styles.disabled,
                ]}
                accessibilityRole="button"
              >
                <View style={styles.attachIconCircle}>
                  {picking ? (
                    <ActivityIndicator size="small" color={styles.accentGlyph.color} />
                  ) : (
                    <Ionicons name="cloud-upload-outline" size={20} color={styles.accentGlyph.color} />
                  )}
                </View>
                <View style={styles.flex}>
                  <Text style={styles.attachTitle}>{t('Upload files')}</Text>
                  <Text style={styles.attachSubtitle}>
                    {files.length >= maxAttachments
                      ? t(`Maximum ${maxAttachments} attachments reached`)
                      : `PNG, JPG, WebP, TXT · ${maxFileMb} MB max`}
                  </Text>
                </View>
                <Ionicons name="add" size={20} color={styles.accentGlyph.color} />
              </FastPressable>

              {errors.attachments ? (
                <View style={styles.errorInlineRow}>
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
            {/* Inline submit action directly below form cards (no empty gap above button) */}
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
                disabled={blocked}
                onPress={confirmSubmit}
                style={({ pressed }) => [styles.send, pressed && styles.sendPressed, blocked && styles.disabled]}
                accessibilityRole="button"
                accessibilityState={{ disabled: blocked, busy: submitting }}
              >
                {submitting ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Ionicons
                    name={failure?.kind === 'uncertain' ? 'refresh-outline' : 'paper-plane-outline'}
                    size={18}
                    color="#FFFFFF"
                  />
                )}
                <Text style={styles.sendText}>
                  {t(submitting ? 'Sending report...' : failure?.kind === 'uncertain' ? 'Retry report' : 'Submit report')}
                </Text>
              </FastPressable>
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      )}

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
