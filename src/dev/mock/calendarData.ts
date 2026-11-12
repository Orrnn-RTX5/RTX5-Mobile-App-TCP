// =============================================================================
// FILE: src/dev/mock/calendarData.ts
//
// WHAT THIS FILE DOES
//   Nothing by itself. It passes on ("re-exports") everything from
//   src/api/economicCalendar.ts, where the real economic calendar code lives.
//
// WHAT THE ECONOMIC CALENDAR IS
//   A list of news events that can move prices, for example an interest-rate
//   decision, with the time, the country/currency, the expected value and how
//   strong the effect may be (impact).
//
// WHY THIS FILE EXISTS
//   The folder name "mock" (made-up data) shows that this path was used for
//   test data in the past. The real data now comes from the internet through
//   src/api/economicCalendar.ts. This file only keeps old imports of this path
//   working. (Checked 2026-11-12: only calendarData.test.ts, next to this
//   file, imports from this path, and it only takes a type.)
// =============================================================================

// "export * from '...'" means: offer every export of that file from here too.
/** Compatibility export for older callers. Production feed lives in api. */
export * from '../../api/economicCalendar';
