// =============================================================================
// FILE: src/ui/components/Calendar/index.ts
//
// Public barrel for the modular Calendar UI component suite.
// =============================================================================

export { Calendar } from './Calendar';
export { CalendarHeader } from './CalendarHeader';
export { WeekdayRow } from './WeekdayRow';
export { MonthGrid } from './MonthGrid';
export { DayCell } from './DayCell';
export { AgendaList } from './AgendaList';
export {
  EventFormModal,
  type EventFormModalProps,
  type EventFormSubmitPayload,
} from './EventFormModal';
export {
  ConflictResolutionModal,
  type ConflictResolutionModalProps,
} from './ConflictResolutionModal';
export {
  CALENDAR_DAY_ROW_HEIGHT,
  CALENDAR_FIXED_MONTH_ROWS,
  CALENDAR_MIN_TOUCH_TARGET,
  CALENDAR_MONTH_GRID_HEIGHT,
  CALENDAR_WEEKDAY_ROW_HEIGHT,
  makeCalendarStyles,
  type CalendarStyles,
} from './styles';
export {
  resetCalendarHapticsCacheForTests,
  triggerCalendarNavigationHaptic,
  triggerCalendarSelectionHaptic,
  type CalendarExpoHapticsModule,
  type CalendarHapticsImpactStyle,
} from './calendarHaptics';
export type {
  AgendaListProps,
  CalendarHeaderProps,
  CalendarProps,
  DayCellProps,
  MonthGridProps,
  WeekdayRowProps,
} from './types';
