// =============================================================================
// FILE: PriceAlertsScreen.tsx
//
// The Price Alerts screen of the chart. A price alert tells the user when the market price of a
// symbol (for example EURUSD) goes above or below a chosen price. Alerts are saved on the server,
// so they work on every device. What the user sees:
// - a top bar with a back arrow and the title "Price Alerts";
// - "NEW ALERT": a form with Symbol (filled with the chart's symbol), Condition (Above / Below),
//   Price and an optional Note, plus a "Set Alert" button;
// - "MY ALERTS": the saved alerts (active ones first, triggered ones after), each with a delete
//   button; or a message when there are none; or an error with "Retry".
// Pull down to refresh the list. While the screen is visible, the list also refreshes every 30 s.
// How it is opened: from the chart settings, or from the Objects screen for one drawing, which
// passes the symbol, price, condition and note in the screen's address so the form is filled in.
// It can also live inside a host view on the chart ("hosted" mode) instead of being its own
// navigation screen. Pieces in order: helpers that read the address values, the props, the
// component (address values, alert list, form state, filling the form from the address, create,
// delete, sorting, layout). Uses the alerts query hooks (list, create, delete), the alert row and
// the styles file.
// =============================================================================

// The app's fast-reacting button.
import { FastPressable as Pressable } from '../../../ui/components/FastPressable';

/**
 * Chart Feature UI: PriceAlertsScreen
 *
 * Lists all active price alerts and provides a form to create new ones.
 * Each alert fires when the market price crosses the target in the chosen
 * direction (above / below). Alerts are stored server-side and persist
 * across devices and sessions.
 *
 * API:
 *  GET    /api/v2/alerts       — list alerts
 *  POST   /api/v2/alerts       — create alert
 *  DELETE /api/v2/alerts/{id}  — delete alert
 */

// Icons, navigation, focus state, React hooks, native pieces, safe-area sizes, theme, user
// preferences, translation, the alerts query hooks and type, the safe back helper, the alert row,
// the styles, and the price text reader.
import Ionicons from '@expo/vector-icons/Ionicons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useIsFocused } from '@react-navigation/native';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator, KeyboardAvoidingView, Platform, RefreshControl, ScrollView, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useIsDarkTheme } from '../../../state/themeMode';
import { useTheme } from '../../../ui/theme/useTheme';
import { useUserPreferences } from '../../../state/userPreferences';
import { useTranslation } from '../../../i18n/useTranslation';
import {
  useAlertsQuery,
  useCreateAlertMutation,
  useDeleteAlertMutation,
} from '../../../query/alerts';
import type { AlertCondition } from '../../../api/alerts';
import { safeRouterBack } from '../../../utils/navigation';
import { AlertRow } from './AlertRow';
import { makePriceAlertsStyles } from './styles';
import { parsePositiveDecimalInput } from '../../../utils/decimalInput';

// Values another screen may pass in the address to fill the form: condition, drawing id and kind,
// note, price and symbol. Each may arrive as one text or a list.
type PriceAlertRouteParams = {
  condition?: string | string[];
  drawingId?: string | string[];
  drawingKind?: string | string[];
  message?: string | string[];
  price?: string | string[];
  symbol?: string | string[];
};

// Takes the first value when a list was passed.
const firstRouteParam = (value: string | string[] | undefined) =>
  Array.isArray(value) ? value[0] : value;

// Symbol from the address: remove slashes (EUR/USD becomes EURUSD), trim and use capitals.
const normalizeRouteSymbol = (value: string | string[] | undefined) =>
  (firstRouteParam(value) ?? '').replace(/\//g, '').trim().toUpperCase();

// Price from the address: accept a comma as the decimal mark. Only a valid price above 0 is kept;
// anything else gives empty text.
const normalizeRoutePrice = (value: string | string[] | undefined) => {
  const raw = (firstRouteParam(value) ?? '').trim().replace(',', '.');
  if (!raw) {
    return '';
  }

  return parsePositiveDecimalInput(raw) !== undefined ? raw : '';
};

// Condition from the address: only "above" or "below" are accepted.
const normalizeRouteCondition = (value: string | string[] | undefined): AlertCondition | undefined => {
  const raw = (firstRouteParam(value) ?? '').trim().toLowerCase();
  return raw === 'above' || raw === 'below' ? raw : undefined;
};

// Note from the address: turn control characters (like line breaks) into spaces and squeeze
// spaces.
const normalizeRouteMessage = (value: string | string[] | undefined) =>
  (firstRouteParam(value) ?? '').replace(/[\u0000-\u001F\u007F]/g, ' ').replace(/\s+/g, ' ').trim();

/**
 * hosted: the screen lives inside a chart host view, not as a navigation screen. hostedActive: in
 * hosted mode, whether it is currently shown. onHostedBack: back action in hosted mode.
 */
export type PriceAlertsScreenProps = Readonly<{
  hosted?: boolean;
  hostedActive?: boolean;
  onHostedBack?: () => void;
}>;

/**
 * The Price Alerts screen: create alerts and see / delete saved ones.
 */
export function PriceAlertsScreen({
  hosted = false,
  hostedActive = false,
  onHostedBack,
}: PriceAlertsScreenProps) {
  // Navigation, translation, address values, theme, dark mode, safe-area sizes and styles.
  const router = useRouter();
  const { t } = useTranslation();
  const routeParams = useLocalSearchParams<PriceAlertRouteParams>();
  const T = useTheme();
  const isDark = useIsDarkTheme();
  const insets = useSafeAreaInsets();

  // useMemo = remembers a calculated value and only recalculates when the listed inputs change.
  // Here: the styles, rebuilt only when the theme changes.
  const styles = useMemo(() => makePriceAlertsStyles(T, isDark), [T, isDark]);

  // Is this screen visible? Hosted mode uses the host's flag instead (see the note below).
  const navigationFocused = useIsFocused();

  // Host instances mount outside any navigator screen, where useIsFocused()
  // is always true — hostedActive is the only truthful signal for them.
  const isScreenFocused = hosted ? hostedActive : navigationFocused;

  // The chart's current symbol and the cleaned address values.
  // Current chart symbol pre-fills the symbol field
  const chartSymbol = useUserPreferences((s) => s.chartSymbol);
  const routePrefillSymbol = useMemo(() => normalizeRouteSymbol(routeParams.symbol), [routeParams.symbol]);
  const routePrefillPrice = useMemo(() => normalizeRoutePrice(routeParams.price), [routeParams.price]);
  const routePrefillCondition = useMemo(() => normalizeRouteCondition(routeParams.condition), [routeParams.condition]);
  const routePrefillMessage = useMemo(() => normalizeRouteMessage(routeParams.message), [routeParams.message]);

  // One text made of all address values. When it changes, new values were passed and the form is
  // filled again.
  const routePrefillKey = useMemo(
    () => [
      routePrefillSymbol,
      routePrefillPrice,
      routePrefillCondition ?? '',
      routePrefillMessage,
      firstRouteParam(routeParams.drawingId) ?? '',
      firstRouteParam(routeParams.drawingKind) ?? '',
    ].join('|'),
    [
      routeParams.drawingId,
      routeParams.drawingKind,
      routePrefillCondition,
      routePrefillMessage,
      routePrefillPrice,
      routePrefillSymbol,
    ],
  );

  // The saved alerts from the server. Loaded (and refreshed every 30 s) only while the screen is
  // visible.
  // ── Alert list ───────────────────────────────────────────────────────────
  const { data: alerts = [], isLoading, isError, refetch, isRefetching } = useAlertsQuery({
    enabled: isScreenFocused,
  });

  // The function that deletes an alert on the server.
  const { mutate: deleteAlert } = useDeleteAlertMutation();

  // useState = a value the screen remembers; changing it redraws the screen. Here: is a
  // pull-to-refresh running?
  // The pull spinner follows the user's own pull only. Tying it to
  // isRefetching dropped it over the list on every open with a cached list
  // (the mount refetch) and again on each 30s poll.
  const [isPullRefreshing, setIsPullRefreshing] = useState(false);

  // useCallback = keeps the same function between redraws. User pulled down: show the spinner and
  // reload the list; hide the spinner when done.
  const handlePullRefresh = useCallback(() => {
    setIsPullRefreshing(true);
    void refetch().finally(() => setIsPullRefreshing(false));
  }, [refetch]);

  // Form fields: symbol (from the address, else the chart's symbol), condition (from the address,
  // else Above), price and note (from the address, else empty).
  // ── Create form state ────────────────────────────────────────────────────
  const [symbol, setSymbol] = useState(routePrefillSymbol || chartSymbol || '');
  const [condition, setCondition] = useState<AlertCondition>(routePrefillCondition ?? 'above');
  const [price, setPrice] = useState(routePrefillPrice);
  const [message, setMessage] = useState(routePrefillMessage);

  // Error texts for the form and for deleting, and which address values were already used.
  const [formError, setFormError] = useState('');
  const [deleteError, setDeleteError] = useState('');
  const [appliedRoutePrefillKey, setAppliedRoutePrefillKey] = useState(routePrefillKey);

  // useRef = a box that keeps a value between redraws without causing a redraw. Here: "a create
  // request is running", checked at once so a fast double tap cannot create two alerts.
  const createAlertInFlightRef = React.useRef(false);

  // Alerts being deleted right now: the ref is checked at once, the state copy greys out their
  // rows.
  const deletingAlertIdsRef = React.useRef<Set<number>>(new Set());
  const [deletingAlertIds, setDeletingAlertIds] = useState<Set<number>>(() => new Set());

  // The function that creates an alert on the server, and whether it is running.
  const { mutate: createAlert, isPending: isCreating } = useCreateAlertMutation();

  // useEffect = runs after the screen is drawn and again when the listed values change. Here: when
  // new address values arrive (for example from the Objects screen), fill the form.
  useEffect(() => {
    // No values, or already used: leave the form as the user left it.
    if (!routePrefillKey || routePrefillKey === appliedRoutePrefillKey) {
      return;
    }

    // Fill each field that was passed; the note is always replaced. Clear an old form error.
    if (routePrefillSymbol) {
      setSymbol(routePrefillSymbol);
    }

    if (routePrefillCondition) {
      setCondition(routePrefillCondition);
    }

    if (routePrefillPrice) {
      setPrice(routePrefillPrice);
    }

    setMessage(routePrefillMessage);
    setFormError('');
    setAppliedRoutePrefillKey(routePrefillKey);
  }, [
    appliedRoutePrefillKey,
    routePrefillCondition,
    routePrefillKey,
    routePrefillMessage,
    routePrefillPrice,
    routePrefillSymbol,
  ]);

  // "Set Alert" pressed: check the form and create the alert.
  const handleCreate = () => {
    // A create request is already running: ignore the tap.
    if (createAlertInFlightRef.current || isCreating) {
      return;
    }

    // Clean the symbol and read the price as a number.
    const trimmedSymbol = symbol.trim().toUpperCase();
    const parsedPrice = parsePositiveDecimalInput(price);

    // No symbol: show an error.
    if (!trimmedSymbol) { setFormError('Symbol is required'); return; }

    // Not a valid price above 0: show an error.
    if (parsedPrice === undefined) {
      setFormError('Enter a valid price greater than 0');
      return;
    }

    // Form is valid: clear the error and mark the request as running.
    setFormError('');
    createAlertInFlightRef.current = true;

    // Send the alert to the server. An empty note is not sent.
    createAlert(
      {
        symbol: trimmedSymbol,
        condition,
        price: parsedPrice,
        message: message.trim() || undefined,
      },
      {
        // Created: empty the price and note, keep the symbol and condition for the next alert.
        onSuccess: () => {
          // Clear form on success, keep symbol for follow-up alerts
          setPrice('');
          setMessage('');
        },

        // Failed: show an investor-read-only or generic error under the form.
        onError: (err: unknown) => {
          const rec = (err as { response?: { status?: number; data?: { error?: string; message?: string } } })?.response;
          if (rec?.status === 403 || rec?.data?.error === 'INVESTOR_READ_ONLY') {
            setFormError(t('Investor sessions are read-only and cannot modify price alerts.'));
          } else {
            setFormError(rec?.data?.message || 'Failed to create alert. Please try again.');
          }
        },

        // Done either way: allow the next create.
        onSettled: () => {
          createAlertInFlightRef.current = false;
        },
      },
    );
  };

  // Trash button pressed for one alert.
  const handleDelete = (id: number) => {
    // This alert is already being deleted: ignore the tap.
    if (deletingAlertIdsRef.current.has(id)) {
      return;
    }

    // Mark the alert as "deleting" (its row greys out) and clear an old delete error.
    const nextDeletingIds = new Set(deletingAlertIdsRef.current);
    setDeleteError('');
    nextDeletingIds.add(id);
    deletingAlertIdsRef.current = nextDeletingIds;
    setDeletingAlertIds(nextDeletingIds);

    // Ask the server to delete it.
    deleteAlert(id, {
      // Failed: show an investor-read-only or generic error above the list.
      onError: (err: unknown) => {
        const rec = (err as { response?: { status?: number; data?: { error?: string; message?: string } } })?.response;
        if (rec?.status === 403 || rec?.data?.error === 'INVESTOR_READ_ONLY') {
          setDeleteError(t('Investor sessions are read-only and cannot modify price alerts.'));
        } else {
          setDeleteError(rec?.data?.message || 'Failed to delete alert. Please try again.');
        }
      },

      // Done either way: remove the "deleting" mark.
      onSettled: () => {
        const next = new Set(deletingAlertIdsRef.current);
        next.delete(id);
        deletingAlertIdsRef.current = next;
        setDeletingAlertIds(next);
      },
    });
  };

  // Active alerts first, then triggered ones (their order otherwise stays the same).
  // Sort: active (not triggered) first, then triggered
  const sorted = useMemo(
    () => [...alerts].sort((a, b) => Number(a.triggered) - Number(b.triggered)),
    [alerts],
  );

  // Screen background, placeholder text color and section icon color.
  const screenBg = T.bg;
  const placeholderColor = isDark ? T.textFaint : '#94A3B8';
  const sectionIconColor = isDark ? T.textMuted : '#64748B';

  // The screen layout.
  return (
    <View style={[styles.screen, { backgroundColor: screenBg }]}>
      {/* Empty space under the phone's status bar. */}
      {/* ── Status bar spacer ── */}
      <View style={{ height: insets.top, backgroundColor: screenBg }} />

      {/* Top bar: back arrow, centered title, and an empty box on the right to keep the title
          centered. */}

      {/* ── Header ── */}
      <View
        style={[
          styles.header,
          { backgroundColor: screenBg },
          Platform.OS === 'ios' && {
            paddingLeft: 12 + insets.left,
            paddingRight: 12 + insets.right,
          },
        ]}
      >
        <Pressable

          // Back: in hosted mode the host closes the screen. Otherwise go back (to chart settings
          // when there is no previous screen).
          onPress={() => {
            if (hosted && onHostedBack) {
              onHostedBack();
              return;
            }

            safeRouterBack(router, '/chart/settings');
          }}

          // React as soon as the finger touches, with no delay.
          activateOnPressIn
          activateOnTouchStart
          unstable_pressDelay={0}
          hitSlop={16}
          style={styles.headerBtn}
        >
          <Ionicons name="arrow-back" size={22} color={T.text} />
        </Pressable>
        <Text style={[styles.headerTitle, { color: T.text }]} numberOfLines={1}>
          {t('Price Alerts')}
        </Text>
        <View style={styles.headerBtn} />
      </View>

      {/* Moves the content up when the keyboard opens (on iPhone). */}
      <KeyboardAvoidingView
        style={styles.flex1}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        {/* Scrolling content, with space at the bottom for the home bar. Taps work while the
            keyboard is open. */}
        <ScrollView
          canCancelContentTouches={Platform.OS === 'ios'}
          style={styles.flex1}
          contentContainerStyle={[
            styles.scrollContent,
            { paddingBottom: Math.max(insets.bottom, 16) + 32 },
            Platform.OS === 'ios' && {
              paddingLeft: insets.left,
              paddingRight: insets.right,
            },
          ]}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="always"
          refreshControl={
            // Pull-to-refresh spinner, colored for the theme.
            <RefreshControl
              refreshing={isPullRefreshing}
              onRefresh={handlePullRefresh}
              tintColor={isDark ? T.textSub : '#131722'}
              colors={[T.accent]}
              progressBackgroundColor={isDark ? T.glass2 : '#FFFFFF'}
            />
          }
        >

          {/* "NEW ALERT" section title with a plus icon. */}
          {/* ── Create Alert Form ── */}
          <View style={styles.sectionHeader}>
            <Ionicons name="add-circle-outline" size={14} color={sectionIconColor} />
            <Text style={styles.sectionTitle}>{t('NEW ALERT')}</Text>
          </View>

          {/* The form card. */}
          <View style={styles.card}>
            {/* Symbol field: typed letters become capitals. */}
            {/* Symbol */}
            <View style={styles.fieldRow}>
              <Text style={[styles.fieldLabel, { color: T.textMuted }]}>{t('Symbol')}</Text>
              <TextInput
                style={[styles.fieldInput, { color: T.text }]}
                value={symbol}
                onChangeText={(v) => setSymbol(v.toUpperCase())}
                placeholder={t('e.g. EURUSD')}
                placeholderTextColor={placeholderColor}
                autoCapitalize="characters"
                returnKeyType="next"
              />
            </View>
            <View style={styles.separator} />

            {/* Condition: two buttons, Above and Below. The chosen one is filled (buy color for
                Above, sell color for Below) with white text. */}

            {/* Condition toggle (`above`, `below`, and `cross` supported by backend `/api/v2/alerts`) */}
            <View style={styles.fieldRow}>
              <Text style={[styles.fieldLabel, { color: T.textMuted }]}>{t('Condition')}</Text>
              <View style={styles.conditionToggle}>
                {/* One button for each condition. */}
                {(['above', 'below', 'cross'] as AlertCondition[]).map((c) => {
                  const activeColor =
                    c === 'above'
                      ? T.trading.buy.primary
                      : c === 'below'
                        ? T.trading.sell.primary
                        : T.accent;
                  return (
                    <Pressable
                      key={c}
                      style={[
                        styles.conditionPill,
                        condition === c && {
                          backgroundColor: activeColor,
                          borderColor: activeColor,
                        },
                      ]}

                      // Tapping a button chooses that condition.
                      onPress={() => setCondition(c)}
                    >
                      {/* Button text with directional symbol; white on the chosen button. */}
                      <Text style={[
                        styles.conditionPillText,
                        { color: condition === c ? '#FFFFFF' : T.textMuted },
                      ]}>
                        {c === 'above' ? `▲ ${t('Above')}` : c === 'below' ? `▼ ${t('Below')}` : `⇅ ${t('Cross')}`}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
            <View style={styles.separator} />

            {/* Price field with a decimal keyboard. */}
            {/* Price */}
            <View style={styles.fieldRow}>
              <Text style={[styles.fieldLabel, { color: T.textMuted }]}>{t('Price')}</Text>
              <TextInput
                style={[styles.fieldInput, { color: T.text }]}
                value={price}
                onChangeText={setPrice}
                placeholder="0.00000"
                placeholderTextColor={placeholderColor}
                keyboardType="decimal-pad"
                returnKeyType="next"
              />
            </View>
            <View style={styles.separator} />

            {/* Optional note shown with the notification. */}
            {/* Message (optional) */}
            <View style={styles.fieldRow}>
              <Text style={[styles.fieldLabel, { color: T.textMuted }]}>{t('Note')}</Text>
              <TextInput
                style={[styles.fieldInput, { color: T.text }]}
                value={message}
                onChangeText={setMessage}
                placeholder={t('Optional notification note')}
                placeholderTextColor={placeholderColor}
                returnKeyType="done"
              />
            </View>

            {/* Form error in red, when there is one. */}
            {/* Error */}
            {!!formError && (
              <View style={styles.errorRow}>
                <Ionicons name="warning-outline" size={14} color={T.down} />
                <Text style={[styles.errorText, { color: T.down }]}>{t(formError)}</Text>
              </View>
            )}

            {/* "Set Alert" button. While the alert is being created it is faded, disabled and shows
                a spinner. */}

            {/* Submit */}
            <Pressable
              style={[styles.createBtn, { backgroundColor: T.accent }, isCreating && { opacity: 0.6 }]}
              onPress={handleCreate}
              disabled={isCreating}
            >
              {isCreating
                ? <ActivityIndicator size="small" color="#FFFFFF" />
                : <Text style={styles.createBtnText}>{t('Set Alert')}</Text>
              }
            </Pressable>
          </View>

          {/* "MY ALERTS" section title, with the number of alerts when there are any. */}
          {/* ── Active Alerts ── */}
          <View style={styles.sectionHeader}>
            <Ionicons name="notifications-outline" size={14} color={sectionIconColor} />
            <Text style={styles.sectionTitle}>
              {t('MY ALERTS')}{alerts.length > 0 ? ` (${alerts.length})` : ''}
            </Text>
          </View>

          {/* Error box: the list could not be loaded (with a Retry button) and / or a delete
              failed. Screen readers announce it. */}
          {(isError || !!deleteError) && (
            <View style={styles.emptyCard} accessibilityLiveRegion="polite">
              <Ionicons name="warning-outline" size={24} color={T.down} />
              {isError && (
                <>
                  <Text style={[styles.emptySubText, { color: T.down }]}>
                    {t('Unable to load alerts. Please try again.')}
                  </Text>

                  {/* Retry button: loads the list again (disabled while a reload is running). */}
                  <Pressable onPress={() => { void refetch(); }} disabled={isRefetching}
                    accessibilityRole="button" style={[styles.createBtn, { backgroundColor: T.accent }]}>
                    <Text style={styles.createBtnText}>{t('Retry')}</Text>
                  </Pressable>
                </>
              )}

              {/* The delete error text, when a delete failed. */}
              {!!deleteError && (
                <Text style={[styles.emptySubText, { color: T.down }]}>{t(deleteError)}</Text>
              )}
            </View>
          )}

          {/* First load: a small spinner. */}
          {isLoading ? (
            <ActivityIndicator size="small" color={T.accent} style={{ marginTop: 24 }} />

          // No alerts (and no load error): an empty-state message telling the user to create one
          // above.
          ) : sorted.length === 0 ? (
            !isError && <View style={styles.emptyCard}>
              <Ionicons name="notifications-off-outline" size={36} color={isDark ? T.textDimmed : '#CBD5E1'} />
              <Text style={[styles.emptyText, { color: T.textMuted }]}>{t('No alerts set')}</Text>
              <Text style={[styles.emptySubText, { color: isDark ? T.textMuted : '#94A3B8' }]}>
                {t('Create an alert above to get notified when a price level is reached')}
              </Text>
            </View>

          // The list of alerts, one row each, with a thin line between rows.
          ) : (
            <View style={styles.card}>
              {sorted.map((alert, idx) => (
                // One alert. Its trash button deletes this alert; the row knows if it is being
                // deleted and if it is the last row.
                <AlertRow
                  key={alert.id}
                  alert={alert}
                  onDelete={() => handleDelete(alert.id)}
                  isDeleting={deletingAlertIds.has(alert.id)}
                  isLast={idx === sorted.length - 1}
                  T={T}
                  isDark={isDark}
                  styles={styles}
                />
              ))}
            </View>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}
