/**
 * Market News feed state, polling, AppState foreground staleness checks,
 * AbortController race safety, two-stage filtering, sorting, and read persistence.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Platform, type AppStateStatus } from 'react-native';
import { subscribeActiveBrokerSession } from '../../state/activeBrokerSession';
import { subscribePublicBrokerContext } from '../../state/publicBrokerContext';
import { subscribeTcpBrokerSwitch } from '../../state/tcpBrokerSwitchEvents';
import { useUserPreferences } from '../../state/userPreferences';
import { registerMemoryPressureListener } from '../../utils/memoryPressure';
import { isAndroidKeyboardGlidePaused } from '../../ui/components/androidKeyboardGlideState';
import {
  capitalizeNewsLabel,
  computeNewsSummaryCounts,
  deriveNewsCategoryFilters,
  estimateNewsReadMinutes,
  filterNewsByScopeAndCategory,
  filterNewsByView,
  formatNewsEditionDate,
  formatNewsTime,
  formatRelativeNewsTime,
  getNewsSourceMonogram,
  NEWS_DATE_TIME_FORMATTER,
  NEWS_DISABLED_MESSAGE,
  NEWS_EMPTY_MESSAGE,
  NEWS_FAILED_MESSAGE,
  NEWS_LOADING_MESSAGE,
  NEWS_UNAVAILABLE_MESSAGE,
  resolveNewsBannerMessage,
  resolveNewsSourceLabel,
  resolveNewsStateMessage,
  sortNewsNewestFirst,
  toggleNewsViewFilter,
} from './newsFeedHelpers';
import { appendReadId, loadReadIds, saveReadIds } from './newsReadStorage';
import {
  deriveSymbolCurrencies,
  fetchNews,
  isNewsAbortError,
  NEWS_DEFAULT_LIMIT,
  NEWS_REFRESH_INTERVAL_MS,
  NewsServiceError,
  resolveActiveNewsEndpointContext,
} from './newsService';
import { formatNewsText } from './newsTextFormatter';
import {
  type CategoryFilter,
  type NewsCategoryOption,
  type NewsErrorKind,
  type NewsItem,
  type NewsQuery,
  type NewsViewFilter,
  type ScopeFilter,
} from './types';

export {
  capitalizeNewsLabel,
  computeNewsSummaryCounts,
  deriveNewsCategoryFilters,
  estimateNewsReadMinutes,
  filterNewsByScopeAndCategory,
  filterNewsByView,
  formatNewsEditionDate,
  formatNewsTime,
  formatRelativeNewsTime,
  getNewsSourceMonogram,
  NEWS_DATE_TIME_FORMATTER,
  NEWS_DISABLED_MESSAGE,
  NEWS_EMPTY_MESSAGE,
  NEWS_FAILED_MESSAGE,
  NEWS_LOADING_MESSAGE,
  NEWS_UNAVAILABLE_MESSAGE,
  resolveNewsBannerMessage,
  resolveNewsSourceLabel,
  resolveNewsStateMessage,
  sortNewsNewestFirst,
  toggleNewsViewFilter,
};

export interface UseNewsFeedOptions {
  /** True only while the News screen/tab is focused and visible. */
  active: boolean;
  /** Optional override for `enableNews` (defaults to `useUserPreferences.enableNews`). */
  enabledOverride?: boolean;
  /** Optional override for `selectedSymbol` (defaults to `useUserPreferences.chartSymbol`). */
  selectedSymbolOverride?: string | null;
  /** Optional fetcher injection for testing. */
  fetcher?: (query: NewsQuery) => Promise<NewsItem[]>;
}

export interface UseNewsFeedResult {
  enabled: boolean;
  selectedSymbol: string | null;
  symbolCurrencies: string[];
  items: NewsItem[];
  scopedCategoryItems: NewsItem[];
  visibleItems: NewsItem[];
  loading: boolean;
  refreshing: boolean;
  loaded: boolean;
  errorKind: NewsErrorKind | null;
  scope: ScopeFilter;
  category: CategoryFilter;
  categoryOptions: NewsCategoryOption[];
  viewFilter: NewsViewFilter;
  selectedId: number | null;
  selectedItem: NewsItem | null;
  selectedTitle: string;
  selectedBody: string;
  readIds: ReadonlySet<string>;
  unreadCount: number;
  importantCount: number;
  activeCategoryLabel: string;
  activeScopeLabel: string;
  stateMessage: string | null;
  bannerMessage: string | null;
  setScope: (scope: ScopeFilter) => void;
  setCategory: (category: CategoryFilter) => void;
  selectViewTab: (tab: NewsViewFilter) => void;
  openItem: (item: NewsItem) => void;
  closeReader: () => void;
  refresh: (asPullToRefresh?: boolean) => Promise<void>;
}

let cachedDefaultNewsItems: NewsItem[] = [];
let cachedDefaultNewsFetchedAt = 0;
let cachedDefaultNewsScopeKey: string | null = null;

function mergeNewsItemsWithStructuralSharing(
  previous: NewsItem[],
  sortedNext: NewsItem[],
): NewsItem[] {
  if (previous.length === 0) return sortedNext;
  const prevById = new Map<number, NewsItem>();
  for (let i = 0; i < previous.length; i += 1) {
    prevById.set(previous[i].id, previous[i]);
  }

  let allSame = previous.length === sortedNext.length;
  const merged = new Array<NewsItem>(sortedNext.length);
  for (let i = 0; i < sortedNext.length; i += 1) {
    const incoming = sortedNext[i];
    const prev = prevById.get(incoming.id);
    const reused =
      prev !== undefined &&
      prev.publishedAt === incoming.publishedAt &&
      prev.title === incoming.title &&
      prev.body === incoming.body &&
      prev.source === incoming.source &&
      prev.category === incoming.category &&
      prev.currency === incoming.currency &&
      prev.priority === incoming.priority
        ? prev
        : incoming;
    merged[i] = reused;
    if (allSame && reused !== previous[i]) {
      allSame = false;
    }
  }
  return allSame ? previous : merged;
}

export function clearCachedNewsFeed(): void {
  cachedDefaultNewsItems = [];
  cachedDefaultNewsFetchedAt = 0;
  cachedDefaultNewsScopeKey = null;
}

registerMemoryPressureListener((reason) => {
  if (reason === 'background' || reason === 'memoryWarning' || reason === 'manual') {
    clearCachedNewsFeed();
  }
});

try {
  subscribeActiveBrokerSession((event) => {
    if (event.type === 'transition' || event.type === 'activated') {
      clearCachedNewsFeed();
    }
  });
} catch {
  // Best-effort cache invalidation; scope-key checks still protect reads.
}

try {
  subscribePublicBrokerContext(() => {
    clearCachedNewsFeed();
  });
} catch {
  // Best-effort cache invalidation; scope-key checks still protect reads.
}

try {
  subscribeTcpBrokerSwitch(() => {
    clearCachedNewsFeed();
  });
} catch {
  // Best-effort cache invalidation; scope-key checks still protect reads.
}

export function useNewsFeed(options: UseNewsFeedOptions): UseNewsFeedResult {
  const { active, enabledOverride, selectedSymbolOverride, fetcher = fetchNews } = options;

  const storeEnableNews = useUserPreferences((s) => s.enableNews);
  const storeChartSymbol = useUserPreferences((s) => s.chartSymbol);

  const enabled = enabledOverride !== undefined ? enabledOverride : storeEnableNews;
  const selectedSymbol =
    selectedSymbolOverride !== undefined ? selectedSymbolOverride : storeChartSymbol || null;

  const activeScopeKey = fetcher === fetchNews ? (resolveActiveNewsEndpointContext()?.scopeKey ?? null) : null;
  const hasDefaultCache =
    fetcher === fetchNews &&
    enabled &&
    cachedDefaultNewsItems.length > 0 &&
    Boolean(activeScopeKey) &&
    cachedDefaultNewsScopeKey === activeScopeKey;

  const [items, setItems] = useState<NewsItem[]>(() => (hasDefaultCache ? cachedDefaultNewsItems : []));
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [loaded, setLoaded] = useState(() => hasDefaultCache);
  const [errorKind, setErrorKind] = useState<NewsErrorKind | null>(null);
  const [scope, setScope] = useState<ScopeFilter>('all');
  const [category, setCategory] = useState<CategoryFilter>('all');
  const [viewFilter, setViewFilter] = useState<NewsViewFilter>('all');
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [readIds, setReadIds] = useState<Set<string>>(() => new Set());

  const readOrderRef = useRef<string[]>([]);
  const controllerRef = useRef<AbortController | null>(null);
  const lastSuccessRef = useRef<number>(hasDefaultCache ? cachedDefaultNewsFetchedAt : 0);
  const readHydratedRef = useRef(false);
  const loadedRef = useRef(loaded);
  loadedRef.current = loaded;
  const itemsCountRef = useRef(items.length);
  itemsCountRef.current = items.length;
  const errorKindRef = useRef(errorKind);
  errorKindRef.current = errorKind;

  // Hydrate persisted read IDs once on mount (merges safely with any IDs read before hydration finishes
  // without allowing pre-hydration opens to clobber stored AsyncStorage IDs).
  useEffect(() => {
    let cancelled = false;
    void loadReadIds().then((storedIds) => {
      if (cancelled) return;
      const preHydrationIds = readOrderRef.current;
      readHydratedRef.current = true;
      if (storedIds.length === 0) {
        if (preHydrationIds.length > 0) {
          void saveReadIds(preHydrationIds);
        }
        return;
      }
      const merged = [...storedIds];
      let addedPreHydration = false;
      for (let i = 0; i < preHydrationIds.length; i += 1) {
        const key = preHydrationIds[i];
        if (!merged.includes(key)) {
          merged.push(key);
          addedPreHydration = true;
        }
      }
      const capped = merged.slice(-500);
      readOrderRef.current = capped;
      setReadIds(new Set(capped));
      if (addedPreHydration) {
        void saveReadIds(capped);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const load = useCallback(
    async (asPullToRefresh = false) => {
      controllerRef.current?.abort();
      const controller = new AbortController();
      controllerRef.current = controller;

      setLoading(true);
      if (asPullToRefresh) {
        setRefreshing(true);
      }

      try {
        const requestScopeKey = fetcher === fetchNews
          ? (resolveActiveNewsEndpointContext()?.scopeKey ?? null)
          : null;
        const next = await fetcher({
          limit: NEWS_DEFAULT_LIMIT,
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;

        lastSuccessRef.current = Date.now();
        let sorted = sortNewsNewestFirst(next);
        setItems((prev) => {
          const merged = mergeNewsItemsWithStructuralSharing(prev, sorted);
          sorted = merged;
          return merged;
        });
        if (fetcher === fetchNews) {
          const currentScopeKey = resolveActiveNewsEndpointContext()?.scopeKey ?? null;
          if (requestScopeKey && currentScopeKey === requestScopeKey) {
            cachedDefaultNewsItems = sorted;
            cachedDefaultNewsFetchedAt = lastSuccessRef.current;
            cachedDefaultNewsScopeKey = requestScopeKey;
          }
        }
        setErrorKind(null);
        setLoaded(true);
      } catch (error) {
        if (controller.signal.aborted || isNewsAbortError(error)) return;
        setErrorKind(error instanceof NewsServiceError ? error.kind : 'failed');
        setLoaded(true);
      } finally {
        if (controllerRef.current === controller) {
          controllerRef.current = null;
          setLoading(false);
          setRefreshing(false);
        } else if (controllerRef.current === null) {
          // Request was aborted externally (e.g. app backgrounding) with no replacement
          // in flight — always clear loading/refreshing so spinners never get stuck.
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [fetcher],
  );

  // Focus + enableNews + AppState foreground staleness + 5-min polling lifecycle.
  // Tears down timers cleanly while backgrounded and staggers foreground-return
  // refetch by 350ms so it never collides with `bootstrapApp()`.
  useEffect(() => {
    if (!active || !enabled) {
      controllerRef.current?.abort();
      controllerRef.current = null;
      setLoading(false);
      setRefreshing(false);
      return undefined;
    }

    const FOREGROUND_RESUME_STAGGER_MS = 350;
    const isForegroundState = (state: AppStateStatus): boolean =>
      Platform.OS === 'ios' ? state !== 'background' : state === 'active';

    let disposed = false;
    let intervalId: ReturnType<typeof setInterval> | null = null;
    let resumeStaggerTimer: ReturnType<typeof setTimeout> | null = null;

    const clearPollingTimers = () => {
      if (intervalId !== null) {
        clearInterval(intervalId);
        intervalId = null;
      }
      if (resumeStaggerTimer !== null) {
        clearTimeout(resumeStaggerTimer);
        resumeStaggerTimer = null;
      }
    };

    const startPolling = () => {
      if (disposed || intervalId !== null) return;
      intervalId = setInterval(() => {
        if (!isForegroundState(AppState.currentState) || isAndroidKeyboardGlidePaused()) return;
        void load(false);
      }, NEWS_REFRESH_INTERVAL_MS);
    };

    if (isForegroundState(AppState.currentState)) {
      const isFreshOnFocus =
        loadedRef.current &&
        itemsCountRef.current > 0 &&
        errorKindRef.current === null &&
        Date.now() - lastSuccessRef.current < NEWS_REFRESH_INTERVAL_MS;
      if (!isFreshOnFocus) {
        void load(false);
      }
      startPolling();
    }

    const appStateSub = AppState.addEventListener('change', (nextState: AppStateStatus) => {
      if (!isForegroundState(nextState)) {
        clearPollingTimers();
        if (nextState === 'background') {
          controllerRef.current?.abort();
          controllerRef.current = null;
          setLoading(false);
          setRefreshing(false);
        }
        return;
      }

      if (nextState !== 'active') return;
      startPolling();
      if (controllerRef.current) return; // request already in flight
      if (Date.now() - lastSuccessRef.current < NEWS_REFRESH_INTERVAL_MS) return;
      if (resumeStaggerTimer !== null) {
        clearTimeout(resumeStaggerTimer);
      }
      resumeStaggerTimer = setTimeout(() => {
        resumeStaggerTimer = null;
        if (disposed || AppState.currentState !== 'active' || controllerRef.current) return;
        void load(false);
      }, FOREGROUND_RESUME_STAGGER_MS);
    });

    return () => {
      disposed = true;
      clearPollingTimers();
      appStateSub.remove();
      controllerRef.current?.abort();
      controllerRef.current = null;
      setLoading(false);
      setRefreshing(false);
    };
  }, [active, enabled, load]);

  // Reload live news automatically when the active broker session or guest
  // broker context switches while this screen stays mounted.
  useEffect(() => {
    if (fetcher !== fetchNews) return undefined;
    const handleBrokerChange = (allowReload: boolean) => {
      controllerRef.current?.abort();
      controllerRef.current = null;
      lastSuccessRef.current = 0;
      setSelectedId(null);
      setItems([]);
      setErrorKind(null);
      setLoaded(false);
      if (allowReload && active && enabled) {
        void load(false);
      } else {
        setLoading(false);
        setRefreshing(false);
      }
    };
    const unsubscribeSession = subscribeActiveBrokerSession((event) => {
      if (event.type === 'activated') {
        handleBrokerChange(true);
      } else if (event.type === 'transition') {
        handleBrokerChange(resolveActiveNewsEndpointContext() !== null);
      }
    });
    const unsubscribePublic = subscribePublicBrokerContext(() => {
      handleBrokerChange(resolveActiveNewsEndpointContext() !== null);
    });
    const unsubscribeTcpBridge = subscribeTcpBrokerSwitch(() => {
      handleBrokerChange(resolveActiveNewsEndpointContext() !== null);
    });
    return () => {
      unsubscribeSession();
      unsubscribePublic();
      unsubscribeTcpBridge();
    };
  }, [active, enabled, fetcher, load]);

  const symbolCurrencies = useMemo(
    () => deriveSymbolCurrencies(selectedSymbol),
    [selectedSymbol],
  );

  const categoryOptions = useMemo(
    () => deriveNewsCategoryFilters(items),
    [items],
  );

  // If a previously selected category disappears from the live backend feed, return to `all`.
  useEffect(() => {
    if (!loaded || category === 'all') return;
    const stillPresent = categoryOptions.some((option) => option.value === category);
    if (!stillPresent) {
      setCategory('all');
    }
  }, [category, categoryOptions, loaded]);

  const scopedCategoryItems = useMemo(
    () => filterNewsByScopeAndCategory(items, scope, category, selectedSymbol),
    [items, scope, category, selectedSymbol],
  );

  const { unreadCount, importantCount } = useMemo(
    () => computeNewsSummaryCounts(scopedCategoryItems, readIds),
    [scopedCategoryItems, readIds],
  );

  const visibleItems = useMemo(
    () => filterNewsByView(scopedCategoryItems, viewFilter, readIds),
    [scopedCategoryItems, viewFilter, readIds],
  );

  const selectedItem = useMemo(
    () => (selectedId === null ? null : items.find((item) => item.id === selectedId) ?? null),
    [items, selectedId],
  );

  const selectedTitle = useMemo(
    () => (selectedItem ? formatNewsText(selectedItem.title, { singleLine: true }) : ''),
    [selectedItem],
  );

  const selectedBody = useMemo(
    () => (selectedItem ? formatNewsText(selectedItem.body) : ''),
    [selectedItem],
  );

  const openItem = useCallback((item: NewsItem) => {
    setSelectedId(item.id);
    const nextOrder = appendReadId(readOrderRef.current, item.id);
    if (nextOrder !== readOrderRef.current) {
      readOrderRef.current = nextOrder;
      setReadIds(new Set(nextOrder));
      if (readHydratedRef.current) {
        void saveReadIds(nextOrder);
      }
    }
  }, []);

  const closeReader = useCallback(() => {
    setSelectedId(null);
  }, []);

  const selectViewTab = useCallback((tab: NewsViewFilter) => {
    setViewFilter((current) => toggleNewsViewFilter(current, tab));
  }, []);

  const activeCategoryLabel =
    categoryOptions.find((option) => option.value === category)?.label ??
    (category === 'all' ? 'All' : capitalizeNewsLabel(category));
  const activeScopeLabel = scope === 'symbol' ? selectedSymbol || 'Current symbol' : 'All';

  const stateMessage = resolveNewsStateMessage({
    loaded,
    loading,
    errorKind,
    totalItemsCount: items.length,
    visibleItemsCount: visibleItems.length,
  });

  const bannerMessage = resolveNewsBannerMessage(errorKind, items.length);

  return {
    enabled,
    selectedSymbol,
    symbolCurrencies,
    items,
    scopedCategoryItems,
    visibleItems,
    loading,
    refreshing,
    loaded,
    errorKind,
    scope,
    category,
    categoryOptions,
    viewFilter,
    selectedId,
    selectedItem,
    selectedTitle,
    selectedBody,
    readIds,
    unreadCount,
    importantCount,
    activeCategoryLabel,
    activeScopeLabel,
    stateMessage,
    bannerMessage,
    setScope,
    setCategory,
    selectViewTab,
    openItem,
    closeReader,
    refresh: load,
  };
}
