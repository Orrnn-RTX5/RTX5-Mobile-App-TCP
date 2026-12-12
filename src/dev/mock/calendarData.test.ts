// =============================================================================
// FILE: src/dev/mock/calendarData.test.ts
//
// WHAT THIS FILE DOES
//   Tests the economic calendar loader in src/api/economicCalendar.ts.
//   It checks three things:
//   1. Many requests at the same moment share ONE network request and ONE
//      parsed result (no wasted work).
//   2. A failed request ends in an error (no made-up events), and a later try
//      can still succeed.
//   3. The 8-second time limit also covers downloading the body of the
//      answer, and the timer is always cleaned up afterwards.
//
// HOW IT WORKS (the trick)
//   The test does NOT import economicCalendar.ts in the normal way. Instead it:
//   a) reads the file as text,
//   b) turns the TypeScript into plain JavaScript (ts.transpileModule),
//   c) runs that JavaScript in a fresh sandbox (runInNewContext from node:vm),
//      where the test hands it FAKE versions of setTimeout, clearTimeout and
//      the network function (timedFetch).
//   This way the test fully controls time and network answers: it decides
//   when a request answers, fails or runs out of time. Each test builds a new
//   sandbox, so the module's in-memory cache starts empty every time.
//
// HOW TO RUN IT
//   node ./scripts/run-tsx-cli.js --test src/dev/mock/calendarData.test.ts
// =============================================================================

import assert from 'node:assert/strict'; // check functions (=== comparisons)
import { readFileSync } from 'node:fs'; // reads a file from the disk
import { resolve } from 'node:path'; // builds a full file path
import { runInNewContext } from 'node:vm'; // runs code in a separate sandbox
import test from 'node:test'; // Node's built-in test runner
import ts from 'typescript'; // the TypeScript compiler (turns TS into JS)

// Only the type of one calendar event. "import type" disappears when the test
// runs; it is used only for type checks.
import type { EconomicEvent } from './calendarData';

// Read src/api/economicCalendar.ts and turn it into plain JavaScript.
// - process.cwd() is the folder the tests are started from (the project root).
// - ES2020 is the JavaScript version to produce.
// - CommonJS means the code uses require() and exports, so the sandbox below
//   can hand in its own fake "require" and "exports".
// .outputText is the produced JavaScript, as one long text.
const compiled = ts.transpileModule(readFileSync(resolve(process.cwd(), 'src/api/economicCalendar.ts'), 'utf8'), {
  compilerOptions: { target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS },
}).outputText;

// A fake server answer: one calendar event in the real backend v1 shape
// ({ count, from, to, items: [...] } with the numeric `event_time` field).
const raw = {
  count: 1,
  from: Date.parse('2026-10-05T00:00:00Z'),
  to: Date.parse('2026-10-11T23:59:59.999Z'),
  items: [
    {
      id: 1,
      title: 'Test event',
      country: 'United States',
      currency: 'USD',
      impact: 'high',
      forecast: '1',
      previous: '2',
      actual: '',
      event_time: Date.parse('2026-10-07T12:00:00Z'),
      all_day: false,
    },
  ],
};

// Helper: makes a promise that the TEST finishes later, from the outside, by
// calling resolve(value) (success) or reject(error) (failure).
const deferred = <T>() => {
  // The "!" tells TypeScript these are filled in before use (just below).
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;

  // Keep the promise's own success/failure functions, to call them later.
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });

  return { promise, resolve, reject };
};

// Builds one fresh sandbox with a fresh copy of economicCalendar.ts.
// Gives back the module's functions plus the fake timers and the requests.
function fixture() {
  // Fake timers: the callbacks are only STORED here (id -> callback).
  // They run only when the test calls them by hand.
  const timers = new Map<number, () => void>();

  // Every network request the module makes is stored here, with its abort
  // signal and a "reply" that the test can resolve or reject.
  const requests: Array<{ signal: AbortSignal; reply: ReturnType<typeof deferred<any>> }> = [];

  // Counter that gives each fake timer an id (1, 2, 3, ...).
  let timerId = 0;

  // An empty object. The module puts its exports here when it runs.
  const exports = {} as {
    fetchEconomicCalendarData: () => Promise<EconomicEvent[]>;
    getInitialEconomicCalendarData: () => EconomicEvent[];
  };

  // The fake network function. It does not go to the internet: it stores the
  // request and gives back a promise that the test finishes later. It stands
  // in for `apiClient` (the authenticated broker-session transport), which
  // economicCalendar.ts calls with a v1-relative endpoint plus its signal.
  const fetchCalendar = (_endpoint: string, { signal }: { signal: AbortSignal }) => {
      const reply = deferred<any>();
      requests.push({ signal, reply });
      return reply.promise;
    };

  // Run the converted module in a new sandbox. The object below becomes the
  // sandbox's global scope: these are the only outside things the module sees.
  runInNewContext(compiled, {
    // Where the module writes its exports, and the real AbortController
    // (used to cancel a request).
    exports, AbortController,

    // Fake setTimeout: store the callback and give back its id. It never runs
    // by itself.
    setTimeout: (task: () => void) => { timers.set(++timerId, task); return timerId; },

    // Fake clearTimeout: remove the stored callback.
    clearTimeout: (id: number) => timers.delete(id),

    // Fake require: hand the module the fakes for each of its imports.
    // The authenticated session capture returns an active test session, so
    // economicCalendar.ts routes through `apiClient` (= fetchCalendar).
    require: (id: string) => {
      if (id.includes('apiClient')) {
        return { apiClient: fetchCalendar };
      }
      if (id.includes('activeBrokerSession')) {
        return {
          captureActiveBrokerSession: () => ({
            session: {
              brokerId: 'test-broker',
              accountLogin: '200019',
              apiBase: 'https://broker.example.com/api/v2',
              cacheNamespace: 'test-broker:200019:test:1',
            },
            credentials: {
              accessToken: 'test-token',
              refreshToken: 'test-refresh',
              expiresAt: '2099-01-01T00:00:00.000Z',
            },
          }),
          subscribeActiveBrokerSession: () => () => undefined,
        };
      }
      if (id.includes('publicBrokerContext')) {
        return {
          getPublicBrokerContext: () => null,
          subscribePublicBrokerContext: () => () => undefined,
          publicBrokerFetch: (path: string, signal?: AbortSignal) => fetchCalendar(path, { signal: signal as AbortSignal }),
        };
      }
      if (id.includes('networkQuality')) {
        return { getAdaptiveTimeoutMs: (ms: number) => ms };
      }
      return { timedFetch: fetchCalendar };
    },

  });

  // Give the test the module's functions plus the fake timers and requests.
  return { ...exports, timers, requests };
}

// TEST 1: 30 screens ask for the calendar at the same moment.
test('calendar prewarm and 30 simultaneous focus loads share one request and parsed result', async () => {
  const f = fixture();

  // Start 30 loads at once. (Array.from with length 30 calls the function 30 times.)
  const loads = Array.from({ length: 30 }, () => f.fetchEconomicCalendarData());

  // Only ONE network request may have been made.
  assert.equal(f.requests.length, 1);

  // Counts how many times the answer is parsed (turned from text into data).
  let parseCount = 0;

  // Let that one request succeed: ok is true, and json() gives the fake event.
  f.requests[0].reply.resolve({ ok: true, json: async () => { parseCount++; return raw; } });

  // Wait until all 30 loads are finished.
  const results = await Promise.all(loads);

  // The answer was parsed only once.
  assert.equal(parseCount, 1);

  // All 30 callers got the very same list object (not 30 copies).
  results.forEach(result => assert.equal(result, results[0]));

  // A new call now comes from the in-memory cache: the same list...
  assert.equal(await f.fetchEconomicCalendarData(), results[0]);

  // ...and there is still only one network request in total.
  assert.equal(f.requests.length, 1);

  // The time-limit timer was cleaned up (no timers left waiting).
  assert.equal(f.timers.size, 0);
});

// TEST 2: a failed request must not invent events, and a retry must work.
test('failed calendar requests reject without fabricated events and allow a later retry', async () => {
  const f = fixture();

  // What a screen would show before any data has arrived.
  const fallback = f.getInitialEconomicCalendarData();

  // Two loads at the same moment (they share one request).
  const first = f.fetchEconomicCalendarData();
  const second = f.fetchEconomicCalendarData();

  // allSettled waits for both and reports, for each, success or failure.
  const rejected = Promise.allSettled([first, second]);

  // Make the network request fail, like when the phone is offline.
  f.requests[0].reply.reject(new Error('offline'));

  // Before any good data, the starting list is empty (no made-up events).
  assert.equal(fallback.length, 0);

  // Both loads failed.
  assert.ok((await rejected).every(result => result.status === 'rejected'));

  // The time-limit timer was cleaned up.
  assert.equal(f.timers.size, 0);

  // Try again. This must start a NEW request (the failure was not remembered).
  const retry = f.fetchEconomicCalendarData();
  assert.equal(f.requests.length, 2);

  // This time the request succeeds.
  f.requests[1].reply.resolve({ ok: true, json: async () => raw });

  // We get the loaded list, not the empty starting list.
  assert.notEqual(await retry, fallback);

  // And again, no timers are left.
  assert.equal(f.timers.size, 0);
});

// TEST 3: the time limit must also cover downloading the body of the answer.
test('calendar timeout protects response body consumption and is removed after parse failure', async () => {
  const f = fixture();

  // A body that has not finished downloading yet (the test controls it).
  const body = deferred<unknown>();
  const pending = f.fetchEconomicCalendarData();

  // The server answered (the headers arrived), but json() still waits for the body.
  f.requests[0].reply.resolve({ ok: true, json: () => body.promise });

  // Give the module one moment to move on to waiting for the body.
  await Promise.resolve();

  // The time-limit timer must still be running while the body downloads.
  assert.equal(f.timers.size, 1, 'timeout remains active while downloading the response body');

  // Pretend 8 seconds have passed: run every stored timer by hand.
  for (const expire of f.timers.values()) expire();

  // The time limit cancelled ("aborted") the request.
  assert.equal(f.requests[0].signal.aborted, true);

  // The body download now fails, as it would after a cancel.
  body.reject(new Error('body aborted'));

  // The load fails with that error...
  await assert.rejects(pending, /body aborted/);

  // ...and the timer was removed.
  assert.equal(f.timers.size, 0);
});
