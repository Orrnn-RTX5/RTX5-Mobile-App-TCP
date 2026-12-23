// =============================================================================
// FILE: src/ui/components/Calendar/types.ts
//
// Strictly typed public prop contracts for the modular `<Calendar />` UI
// component suite (`Calendar`, `CalendarHeader`, `WeekdayRow`, `MonthGrid`,
// `DayCell`, `AgendaList`). Zero `any`.
// =============================================================================

import type { ReactNode } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import type {
  CalendarDayMarker,
  CalendarEvent,
  CalendarLoadStatus,
  CalendarViewMode,
  UseCalendarOptions,
} from '../../../hooks/useCalendar';
import type {
  CalendarDateRange,
  CalendarMonthMatrix,
  CalendarSelectionMode,
  CalendarTimezone,
  IsoDateString,
  WeekdayLabelItem,
} from '../../../utils/calendarDate';
import type { CalendarStyles } from './styles';

export interface CalendarHeaderProps {
  readonly monthLabel: string;
  readonly canGoPrevious: boolean;
  readonly canGoNext: boolean;
  readonly onPrevious: () => void;
  readonly onNext: () => void;
  readonly onTodayPress?: () => void;
  readonly showTodayButton?: boolean;
  readonly todayLabel?: string;
  readonly viewMode?: CalendarViewMode;
  readonly collapsible?: boolean;
  readonly onToggleViewMode?: () => void;
  readonly previousAccessibilityLabel?: string;
  readonly nextAccessibilityLabel?: string;
  readonly styles: CalendarStyles;
  readonly iconColor: string;
  readonly testID?: string;
}

export interface WeekdayRowProps {
  readonly labels: readonly WeekdayLabelItem[];
  readonly styles: CalendarStyles;
  readonly testID?: string;
}

/**
 * Strictly primitive props for `React.memo(DayCell)` so selecting a single day
 * only re-renders the previously selected cell and the newly selected cell.
 */
export interface DayCellProps {
  readonly date: IsoDateString;
  readonly day: number;
  readonly isToday: boolean;
  readonly isSelected: boolean;
  readonly isInRange: boolean;
  readonly isRangeStart: boolean;
  readonly isRangeEnd: boolean;
  readonly isDisabled: boolean;
  readonly isOutsideMonth: boolean;
  readonly isWeekend: boolean;
  readonly eventCount: number;
  readonly dotColor1: string | null;
  readonly dotColor2: string | null;
  readonly dotColor3: string | null;
  readonly showEventCountBadge: boolean;
  readonly accessibilityLabel: string;
  readonly onPress: (date: IsoDateString) => void;
  readonly styles: CalendarStyles;
  readonly testID?: string;
}

export interface MonthGridProps {
  readonly matrix: CalendarMonthMatrix;
  readonly todayIso: IsoDateString;
  readonly locale: string;
  readonly mode: CalendarSelectionMode;
  readonly selectedDate: IsoDateString | null;
  readonly selectedRange: CalendarDateRange;
  readonly selectedDateSet: ReadonlySet<IsoDateString>;
  readonly dayMarkerByDate: ReadonlyMap<IsoDateString, CalendarDayMarker>;
  readonly isDayDisabled: (date: IsoDateString) => boolean;
  readonly onDayPress: (date: IsoDateString) => void;
  readonly showEventCountBadge?: boolean;
  readonly styles: CalendarStyles;
  readonly pageWidth?: number;
  readonly testID?: string;
}

export interface AgendaListProps<TEvent extends CalendarEvent = CalendarEvent> {
  readonly title: string;
  readonly events: readonly TEvent[];
  readonly status: CalendarLoadStatus;
  readonly isLoading: boolean;
  readonly isRefreshing?: boolean;
  readonly isOffline: boolean;
  readonly error: string | null;
  readonly timezone: CalendarTimezone;
  readonly locale: string;
  readonly onEventPress?: (event: TEvent) => void;
  readonly onRetry?: () => void;
  readonly onRefresh?: () => void;
  readonly renderEventItem?: (event: TEvent, index: number) => ReactNode;
  readonly emptyTitle?: string;
  readonly emptySubtitle?: string;
  readonly offlineBannerText?: string;
  readonly styles: CalendarStyles;
  readonly iconColor: string;
  readonly accentColor: string;
  readonly testID?: string;
}

export interface CalendarProps<TEvent extends CalendarEvent = CalendarEvent>
  extends UseCalendarOptions<TEvent> {
  /** Enable horizontal virtualized month paging (`FlatList` with `getItemLayout`). Defaults to `true`. */
  readonly enableHorizontalPaging?: boolean;
  /** Allow collapsing the 6-row Month Grid into a single active Week Strip via Reanimated. Defaults to `true`. */
  readonly collapsible?: boolean;
  /** Show the "Today" quick-jump pill in the header. Defaults to `true`. */
  readonly showTodayButton?: boolean;
  /** Show the embedded `AgendaList` below the calendar card. Defaults to `false`. */
  readonly showAgenda?: boolean;
  /** Show numeric event count badge on days with more than 3 events. Defaults to `true`. */
  readonly showEventCountBadge?: boolean;
  /** Enable subtle OTA-safe haptic feedback on day selection and navigation. Defaults to `true`. */
  readonly enableHaptics?: boolean;
  /** Optional tap callback for an agenda event row. */
  readonly onEventPress?: (event: TEvent) => void;
  /** Optional custom agenda row renderer. */
  readonly renderEventItem?: (event: TEvent, index: number) => ReactNode;
  /** Custom copy overrides for localization / domain customization. */
  readonly todayLabel?: string;
  readonly agendaTitle?: string;
  readonly emptyAgendaTitle?: string;
  readonly emptyAgendaSubtitle?: string;
  readonly offlineBannerText?: string;
  /** Container style override. */
  readonly style?: StyleProp<ViewStyle>;
  readonly testID?: string;
}
