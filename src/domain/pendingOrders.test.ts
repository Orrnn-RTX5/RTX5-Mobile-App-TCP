import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import React from 'react';
import ts from 'typescript';
import {
  endOfUtcDaySeconds,
  isStopLimitPendingType,
  ORDER_TIME_DAY,
  ORDER_TIME_GTC,
  ORDER_TIME_SPECIFIED,
  ORDER_TIME_SPECIFIED_DAY,
  pendingExpiry,
  pendingMinimumDistance,
  pendingPoint,
  pendingTimeTypeCode,
  roundPendingPrice,
} from './pendingOrders';
import { buildPendingOrderRequestBody } from '../api/orders/pendingOrderPayload';
import { normalizePendingOrderDto } from '../api/orders/pendingOrders';
import {
  defaultSpecifiedDateTimeExpirySeconds,
  defaultSpecifiedDayExpirySeconds,
  formatPendingExpiryDate,
  formatPendingExpiryTime,
  isEndOfLocalDayTimestamp,
  pendingExpiryEndOfLocalDate,
  pendingExpiryWithLocalDate,
  pendingExpiryWithLocalTime,
} from '../features/trade/pendingExpirationDate';
import { FONT_SIZE, FONT_WEIGHT } from '../ui/theme/typography';

function loadPendingOrderFieldsModule() {
  const filePath = resolve(process.cwd(), 'src/features/trade/PendingOrderFields.tsx');
  const sourceText = readFileSync(filePath, 'utf8');
  const sourceFile = ts.createSourceFile(filePath, sourceText, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const bodyWithoutImports = sourceFile.statements
    .filter(node => !ts.isImportDeclaration(node))
    .map(node => node.getText(sourceFile))
    .join('\n');
  const compiled = ts.transpileModule(bodyWithoutImports, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React },
  }).outputText;

  const exports: Record<string, any> = {};
  const noopComponent = () => null;
  runInNewContext(compiled, {
    exports,
    React,
    memo: React.memo,
    useEffect: React.useEffect,
    useState: React.useState,
    Platform: { OS: 'ios' },
    Text: noopComponent,
    TextInput: noopComponent,
    View: noopComponent,
    Calendar: noopComponent,
    FastPressable: noopComponent,
    useTheme: () => ({}),
    endOfUtcDaySeconds,
    isStopLimitPendingType,
    pendingMinimumDistance,
    pendingPoint,
    roundPendingPrice,
    defaultSpecifiedDateTimeExpirySeconds,
    defaultSpecifiedDayExpirySeconds,
    formatPendingExpiryDate,
    formatPendingExpiryTime,
    isEndOfLocalDayTimestamp,
    pendingExpiryEndOfLocalDate,
    pendingExpiryWithLocalDate,
    pendingExpiryWithLocalTime,
    FONT_SIZE,
    FONT_WEIGHT,
  });

  return { sourceText, exports };
}

test('ORDER_TIME_SPECIFIED_DAY constants and end-of-day expiry calculation', () => {
  assert.equal(ORDER_TIME_GTC, 0);
  assert.equal(ORDER_TIME_DAY, 1);
  assert.equal(ORDER_TIME_SPECIFIED, 2);
  assert.equal(ORDER_TIME_SPECIFIED_DAY, 3);

  assert.equal(pendingTimeTypeCode('GTC'), ORDER_TIME_GTC);
  assert.equal(pendingTimeTypeCode('DAY'), ORDER_TIME_DAY);
  assert.equal(pendingTimeTypeCode('GTD'), ORDER_TIME_SPECIFIED);
  assert.equal(pendingTimeTypeCode('SPECIFIED_DAY'), ORDER_TIME_SPECIFIED_DAY);

  const nextYear = new Date().getFullYear() + 1;
  const sampleDateSeconds = Math.floor(Date.UTC(nextYear, 6, 15, 10, 30, 0) / 1000);
  const resolvedExpiry = pendingExpiry('SPECIFIED_DAY', sampleDateSeconds);
  const expectedEndOfUtcDay = Math.floor(Date.UTC(nextYear, 6, 15, 23, 59, 59) / 1000);
  assert.equal(resolvedExpiry, expectedEndOfUtcDay);
});

test('pendingOrderPayload and normalizePendingOrderDto round-trip SPECIFIED_DAY cleanly', () => {
  const nextYear = new Date().getFullYear() + 1;
  const sampleDateSeconds = Math.floor(Date.UTC(nextYear, 6, 15, 14, 0, 0) / 1000);
  const expectedEndOfDay = Math.floor(Date.UTC(nextYear, 6, 15, 23, 59, 59) / 1000);
  const body = buildPendingOrderRequestBody({
    account_login: 9003,
    symbol: 'EURUSD',
    side: 'buy',
    type: 'buy_limit',
    volume: 0.1,
    price: 1.085,
    time_in_force: 'SPECIFIED_DAY',
    expiry: sampleDateSeconds,
    execution_policy: 'BOC',
  });

  assert.equal(body.time_in_force, 'SPECIFIED_DAY');
  assert.equal(body.time_type, ORDER_TIME_SPECIFIED_DAY);
  assert.equal(body.expiry, expectedEndOfDay);
  assert.equal(body.execution_policy, 'BOC');

  const normalizedFromTimeType = normalizePendingOrderDto({
    ticket: 5501,
    account_login: 9003,
    symbol: 'EURUSD',
    type: 'buy_limit',
    volume: '0.1',
    price: '1.08500',
    time_setup: Math.floor(Date.now() / 1000),
    time_type: ORDER_TIME_SPECIFIED_DAY,
    time_expiry: expectedEndOfDay,
    status: 'pending',
  });

  assert.equal(normalizedFromTimeType.timeInForce, 'SPECIFIED_DAY');
  assert.equal(normalizedFromTimeType.expiry, expectedEndOfDay);
});

test('PendingOrderFields exposes Specified day option and wires SPECIFIED_DAY selection cleanly', () => {
  const { sourceText, exports } = loadPendingOrderFieldsModule();
  const resolveSelection = exports.resolvePendingExpirationOptionSelection as (
    key: 'GTC' | 'DAY' | 'SPECIFIED' | 'SPECIFIED_DAY',
    currentExpiry: number | null,
    nowMs?: number,
  ) => { timeInForce: string; expiry: number | null; specifiedMode?: 'datetime' | 'day' };

  assert.equal(typeof resolveSelection, 'function');

  // Selecting SPECIFIED_DAY with no prior expiry produces a future 23:59:59 UTC timestamp and SPECIFIED_DAY mode.
  const middayMs = Date.UTC(2030, 5, 10, 12, 0, 0);
  const middaySec = Math.floor(middayMs / 1000);
  const middaySelection = resolveSelection('SPECIFIED_DAY', null, middayMs);
  assert.equal(middaySelection.timeInForce, 'SPECIFIED_DAY');
  assert.equal(middaySelection.specifiedMode, 'day');
  assert.ok(middaySelection.expiry !== null && middaySelection.expiry > middaySec);
  assert.equal(middaySelection.expiry, endOfUtcDaySeconds(middaySec));

  // Near UTC midnight, SPECIFIED_DAY rolls forward to the next UTC day end so expiry stays > nowSec.
  const nearMidnightMs = Date.UTC(2030, 5, 10, 23, 59, 30);
  const nearMidnightSec = Math.floor(nearMidnightMs / 1000);
  const rolledSelection = resolveSelection('SPECIFIED_DAY', null, nearMidnightMs);
  assert.equal(rolledSelection.timeInForce, 'SPECIFIED_DAY');
  assert.ok(rolledSelection.expiry !== null && rolledSelection.expiry > nearMidnightSec);
  assert.equal(rolledSelection.expiry, endOfUtcDaySeconds(nearMidnightSec + 86400));

  // Selecting SPECIFIED_DAY preserves a valid future chosen day and serializes to wire time_type === 3.
  const futureChosenDaySec = Math.floor(Date.UTC(2030, 6, 15, 10, 30, 0) / 1000);
  const preservedSelection = resolveSelection('SPECIFIED_DAY', futureChosenDaySec, middayMs);
  assert.equal(preservedSelection.timeInForce, 'SPECIFIED_DAY');
  assert.equal(preservedSelection.expiry, Math.floor(Date.UTC(2030, 6, 15, 23, 59, 59) / 1000));

  const wireBody = buildPendingOrderRequestBody({
    account_login: 9003,
    symbol: 'EURUSD',
    side: 'buy',
    type: 'buy_limit',
    volume: 0.1,
    price: 1.085,
    time_in_force: preservedSelection.timeInForce as 'SPECIFIED_DAY',
    expiry: preservedSelection.expiry,
  });
  assert.equal(wireBody.time_in_force, 'SPECIFIED_DAY');
  assert.equal(wireBody.time_type, ORDER_TIME_SPECIFIED_DAY);
  assert.equal(wireBody.time_type, 3);
  assert.equal(wireBody.expiry, preservedSelection.expiry);

  // Switching from SPECIFIED_DAY to SPECIFIED yields GTD with seconds === 0.
  const gtdSelection = resolveSelection('SPECIFIED', preservedSelection.expiry, middayMs);
  assert.equal(gtdSelection.timeInForce, 'GTD');
  assert.equal(gtdSelection.specifiedMode, 'datetime');
  const gtdExpiry = gtdSelection.expiry ?? 0;
  assert.ok(gtdExpiry > middaySec);
  assert.equal(new Date(gtdExpiry * 1000).getSeconds(), 0);

  // Source regressions: option exists, handleSelectOption delegates and passes selection.timeInForce,
  // endOfUtcDaySeconds is imported, iOS font scaling stays intact, and HH:mm input is guarded against SPECIFIED_DAY.
  assert.match(sourceText, /SPECIFIED_DAY/);
  assert.match(sourceText, /Specified day/);
  assert.match(sourceText, /import\s*\{[^}]*endOfUtcDaySeconds[^}]*\}\s*from\s*'\.\.\/\.\.\/domain\/pendingOrders'/);
  assert.match(sourceText, /resolvePendingExpirationOptionSelection\(key,\s*expiry\)/);
  assert.match(sourceText, /onChange\(selection\.timeInForce,\s*selection\.expiry\)/);
  assert.match(sourceText, /return\s*\{\s*timeInForce:\s*'SPECIFIED_DAY'/);
  assert.match(sourceText, /adjustsFontSizeToFit=\{Platform\.OS === 'ios'\}/);
  assert.match(sourceText, /value !== 'SPECIFIED_DAY' && specifiedMode === 'datetime'/);
});
