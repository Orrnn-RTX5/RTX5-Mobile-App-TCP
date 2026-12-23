// =============================================================================
// FILE: chartPositionControls.test.ts
//
// Tests for chartPositionControls.ts and the code around it: the controls on an open position line
// on the chart (close, reverse, move SL/TP). A position is an open trade; its ticket is the
// broker's id number; SL/TP = stop loss / take profit; P/L = profit/loss. The chart WebView sends
// "intents" (requests such as "close this position") to the app. These must be checked hard, so
// that a stale or wrong message can never act on the wrong trade. How it checks: it runs the real
// functions (fill parsing, position merging, overlay building, intent checks, the action lock,
// profit display, reverse flow, SL/TP rules) with one sample EURUSD buy position and small changes
// to it. Rules protected here:
// - a confirmed fill shows the position at once with the exact ticket and entry price;
// - unconfirmed or partial answers never create a position;
// - intents with a wrong session, chart, symbol, key or ticket are rejected;
// - one ticket cannot get two actions at once; a failure frees it again;
// - the P/L shown is the server value; prices and lots use broker precision;
// - reverse opens the opposite trade only after the close is confirmed;
// - SL/TP changes follow the broker's distance, side, tick and freeze rules.
// =============================================================================

// Test tools and the real functions under test: position controls, fill and execution evidence
// parsing, the position merge helper, the overlay builder, the SL/TP label formatter, the SL/TP
// rule checker and the WebView message parser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { positionControlKey, validatePositionIntent, createPositionActionGate, positionProfitDisplay,
  formatPositionLots, reverseConfirmedPosition, validatePositionLevelIntent, type ChartPositionIntent } from './chartPositionControls';
import { confirmedPositionFill } from '../../api/orders/confirmedPositionFill';
import { resolveBrokerExecutionEvidence } from '../../api/orders/executionEvidence';
import { buildMergedPositions } from '../../state/positionsState.helpers';
import { buildChartOverlayPayload } from './chartOverlays/buildPayload';
import { formatTpSlOverlayValueLabel } from './chartOverlays/orderHelpers';
import { validatePositionLevelChange } from '../trade/positionLevelValidation';
import { parseChartBridgeMessage } from './chartWebViewBoundary';
import type { PositionItem } from '../../domain/tradingModels';
import type { ChartColorsConfig } from '../../state/userPreferences';

// The chart's current scope: which broker session, which chart data, which chart build
// ("generation") and which symbol. Every intent must match it.
const scope = { sessionScope: 'broker/server/account/epoch', dataContextSig: 'broker/server/account/epoch:EURUSD:M1', chartGeneration: 3, symbol: 'EURUSD' };

// A sample EURUSD buy. Its ticket is a very long number kept as text, to make sure it is never
// rounded (it is too big for a normal JavaScript number).
const position: PositionItem = { id:'90071992547409931234', symbol:'EURUSD', side:'buy', volume:0.003,
  openPrice:1.1, currentPrice:1.101, pnl:12.5, swap:-0.25, commission:-0.1, openTime:'2026-10-14T05:00:00Z', sl:1.09, tp:1.12 };

// A valid "close this position" intent for that position.
const intent: ChartPositionIntent = { ...scope, type:'CHART_POSITION_ACTION', positionId:position.id,
  positionKey:positionControlKey(scope.sessionScope, position.id, position.symbol), requestId:1, action:'close' };

// The few chart colors the overlay builder needs.
const colors = { background:'#111827', tradeOpen:'#2962FF', tradeStopOut:'#ef4444', tradeTpSl:'#22c55e' } as ChartColorsConfig;

// Helper: build the chart lines for some positions on the EURUSD chart (EUR account, 5 price
// digits, lot step 0.001), with optional changes.
const overlay = (positions: PositionItem[], extras: Record<string, unknown> = {}) => buildChartOverlayPayload({
  chartSymbol:'EURUSD', candles:[], positions, colors, sellColor:'#ef4444', accountCurrency:'EUR', priceDigits:5,
  volumeStep:0.001, positionControlScope:scope, showOnChart:{buyTrade:true, sellTrade:true,slTpLevels:true}, ...extras,
});

// A confirmed "filled, opened" answer from the broker is turned into a position at once. It must
// keep the exact ticket and entry price, and stay visible even if an older position list (still
// empty) arrives right after.
test('confirmed fill merges immediately, keeps the exact broker ticket and entry, survives old empty snapshots', () => {
  const fill = confirmedPositionFill({position_ticket:position.id,status:'filled',action:'opened',price:1.10017,
    volume:0.003,symbol:'EURUSD',side:'buy',profit:-0.09}, Date.now());
  assert.ok(fill); assert.equal(fill.ticket,position.id);

  // Merge the fill into an empty list, mark it as just created (like the store does), then merge
  // an empty list on top: the new position must be kept for a short time.
  const merged = buildMergedPositions([], [fill], {preserveMissingExisting:true});

  // Match the store's causal retention marker set by upsertPosition.
  merged[0].clientCreatedAt = Date.now();
  const retained = buildMergedPositions(merged, [], {preserveOptimisticMs:30_000});
  assert.equal(retained.length,1);

  // One entry line at the fill price, tied to the ticket, labelled with the lots and P/L, and not
  // draggable.
  const lines = overlay(retained).priceLines;
  assert.equal(lines.filter(line=>line.id.startsWith('open-')).length,1);
  assert.equal(lines[0].price,1.10017);
  assert.equal(lines[0].positionControl?.positionId,position.id);
  assert.equal(lines[0].labelSideText,'BUY 0.003');
  assert.equal(lines[0].labelValueText,'-0.09 EUR');
  assert.equal(lines[0].dragKey,undefined);
});

// Only a complete "filled, opened" answer counts. "Accepted", "rejected", an "increased" (netted)
// position, or an answer missing volume, ticket or price gives no position.
test('accepted/pending/unfilled requests and incomplete or netted receipts never invent an open position', () => {
  const fill = {position_ticket:position.id,status:'filled',action:'opened',price:1.1,volume:0.003,symbol:'EURUSD',side:'buy'};
  for (const change of [{status:'accepted'}, {status:'rejected'}, {action:'increased'}, {volume:undefined}, {position_ticket:undefined}, {price:undefined}]) {
    assert.equal(confirmedPositionFill({...fill,...change}),null);
  }

  // A ticket given as text is kept exactly. A ticket given as a number that is too big to be exact
  // is not trusted as a confirmation.
  assert.equal(resolveBrokerExecutionEvidence({position_ticket:position.id,price:1.1}).ticket,position.id);
  assert.equal(resolveBrokerExecutionEvidence({position_ticket:9007199254740994,price:1.1}).confirmed,false);
});

// A position list with the same row twice gives one position. A partial close lowers the lots
// shown on the line. A "closed" status removes all its lines.
test('snapshots deduplicate, partial closes update remaining lots, terminal closes remove active levels only', () => {
  const dto = {ticket:position.id,symbol:'EURUSD',side:'buy',volume:0.002,price_open:1.1,profit:4,price_sl:1.09,price_tp:1.12};
  const partial = buildMergedPositions([position], [dto,dto]);
  assert.equal(partial.length,1); assert.equal(partial[0].volume,0.002);
  assert.equal(overlay(partial).priceLines.find(line=>line.id.startsWith('open-'))?.labelSideText,'BUY 0.002');
  const closed = buildMergedPositions(partial,[{ticket:position.id,status:'closed'}], {preserveMissingExisting:true});
  assert.equal(overlay(closed).priceLines.length,0);
});

// The valid intent is accepted. Each wrong field (other account, old chart build, old chart data,
// other symbol, other ticket, wrong key, bad request id, unknown action, wrong types) is rejected,
// and so is an intent for a position that is not in the list.
test('typed intents reject missing/wrong session, chart generation, context, symbol, key, ticket and malformed fields', () => {
  assert.ok(validatePositionIntent(intent,scope,[position]));
  for (const patch of [{sessionScope:'other-account'}, {chartGeneration:2}, {dataContextSig:'old-chart'}, {symbol:'GBPUSD'},
    {positionId:'some-other-ticket'}, {positionKey:'wrong'}, {requestId:NaN}, {requestId:0}, {action:'executeJS'},
    {groupPositionIds:[123]}, {positionId:123}]) assert.equal(validatePositionIntent({...intent,...patch},scope,[position]),null);

  assert.equal(validatePositionIntent(intent,scope,[]),null);

  // The WebView message parser accepts the intent, but not when a number field arrives as text.
  assert.ok(parseChartBridgeMessage(JSON.stringify(intent)));
  assert.equal(parseChartBridgeMessage(JSON.stringify({...intent,chartGeneration:'3'})),null);
});

// A position on "EURUSDm" (broker suffix) is accepted on the EURUSD chart. A GBPUSD position is
// kept in the list but not drawn here. The same ticket on two servers gets different keys.
test('existing symbol resolver scopes aliases while other symbols remain stored and excluded', () => {
  const alias = {...position,symbol:'EURUSDm'};
  const aliasIntent = {...intent,symbol:alias.symbol,positionKey:positionControlKey(scope.sessionScope,alias.id,alias.symbol)};
  assert.ok(validatePositionIntent(aliasIntent,scope,[alias]));
  const rows = [position,{...position,id:'2',symbol:'GBPUSD'}];
  assert.equal(overlay(rows).priceLines.filter(line=>line.id.startsWith('open-')).length,1);
  assert.equal(rows.length,2);
  assert.notEqual(positionControlKey('serverA',position.id,position.symbol),positionControlKey('serverB',position.id,position.symbol));
});

// A finished SL drag message is valid only if its drag key, level (SL or TP), phase, price and
// chart data all match the same ticket. Any mismatch is rejected.
test('drag bridge binds proposed price and level role to the same exact ticket as its drag key',()=>{
  const drag = { ...intent,type:'CHART_TRADE_LINE_DRAG',levelRole:'sl',phase:'end',dragKey:`position-stop:sl:${position.id}`,price:1.101 };
  assert.ok(validatePositionLevelIntent(drag,scope,[position]));
  for (const patch of [{dragKey:'position-stop:sl:other'}, {levelRole:'tp'}, {phase:'tap'}, {price:NaN}, {price:0}, {dataContextSig:'old'}]) {
    assert.equal(validatePositionLevelIntent({...drag,...patch},scope,[position]),null);
  }
});

// The action lock for each ticket ("gate").
test('duplicate intents and concurrent requests for one ticket cannot submit twice; failure releases the lock', async () => {
  // The same intent can be claimed only once.
  const gate = createPositionActionGate(); assert.equal(gate.claim(intent),true); assert.equal(gate.claim(intent),false);

  // While one action runs for the ticket, a new request cannot claim it and a second run fails
  // with "already pending".
  let finish!:()=>void; const pending = gate.run(intent.positionKey,()=>new Promise<void>(resolve=>{finish=resolve;}));
  assert.equal(gate.claim({...intent,requestId:2}),false);
  await assert.rejects(gate.run(intent.positionKey,async()=>{}),/already pending/);

  // After it ends, a run that fails with a broker rejection passes the error on and still frees
  // the lock, so a new request can be claimed.
  finish(); await pending;
  await assert.rejects(gate.run(intent.positionKey,async()=>{throw new Error('broker rejected');}),/broker rejected/);
  assert.equal(gate.claim({...intent,requestId:3}),true);
});

// P/L streams live from fresh BUY Bid and SELL Ask ticks — using the broker-calibrated factor
// when the position moved away from entry, and falling back to the Trade-row estimator when
// newly opened at entry (`currentPrice === openPrice`). Stale, expired, or wrong-side quotes
// fall back cleanly to the server snapshot P/L; missing server P/L returns null.
test('P/L uses fresh BUY Bid and SELL Ask ticks for calibrated and newly opened positions, with safe stale fallback', () => {
  const quote = {bid:1.102,ask:1.103,lastReceivedAt:10_000};
  const buy = positionProfitDisplay(position,quote,10_100);
  assert.equal(buy.estimated,true);
  // Canonical floating P/L (`profit + swap`, excluding -0.10 entry commission settled in Balance) = 25.45
  assert.ok(Math.abs(buy.value! - 25.45) < 1e-8);

  const sell = {...position,side:'sell' as const,openPrice:1.104,currentPrice:1.103};
  const result = positionProfitDisplay(sell,{...quote,ask:1.102},10_100);
  assert.equal(result.estimated,true);
  assert.ok(Math.abs(result.value! - 25.45) < 1e-8);

  // Newly opened position sitting at entry (`currentPrice === openPrice`, `pnl: 0`) streams live on the first tick.
  const newlyOpened = {...position,currentPrice:position.openPrice,pnl:0,swap:0,commission:0};
  const freshBuy = positionProfitDisplay(newlyOpened,quote,10_100);
  assert.equal(freshBuy.estimated,true);
  assert.ok(Math.abs(freshBuy.value! - 0.6) < 1e-8);

  assert.deepEqual(positionProfitDisplay(position,{...quote,stale:true},10_100),{value:12.6,estimated:false});
  assert.deepEqual(positionProfitDisplay(position,quote,100_000),{value:12.6,estimated:false});
  assert.deepEqual(positionProfitDisplay({...position,pnl:NaN},quote,10_100),{value:null,estimated:false});
  assert.equal(positionProfitDisplay(position,{ask:1.102,lastReceivedAt:10_000},10_100).estimated,false);
});

// For currencies, yen pairs, gold, silver, crypto and indices, the TP label uses the shared
// formatter (with broker precision & currency conversion), and the lines sit at exact prices.
test('entry and protection prices use broker precision across asset classes; lot steps preserve actual remaining volume', () => {
  for (const [symbol,price,digits] of [['EURUSD',1.10017,5],['GBPUSD',1.24567,5],['USDJPY',149.123,3],
    ['XAUUSD',2711.123,3],['XAGUSD',31.1234,4],['BTCUSD',61000.12,2],['US30',42001.5,1]] as const) {
    const p = {...position,symbol,openPrice:price,currentPrice:price,pnl:0,swap:0,commission:0,tp:price+1,sl:price-1};
    const payload = overlay([p],{chartSymbol:symbol,priceDigits:digits,positionControlScope:{...scope,symbol}});
    assert.equal(
      payload.priceLines.find(line=>line.id.startsWith('tp-'))?.labelValueText,
      formatTpSlOverlayValueLabel(symbol, 'buy', price, price + 1, p.volume, {
        accountCurrency: 'EUR',
        position: p,
        digits,
      }) || (price+1).toFixed(digits),
    );

    assert.equal(payload.priceLines.find(line=>line.id.startsWith('tp-'))?.price,price+1);
    assert.equal(payload.priceLines.find(line=>line.id.startsWith('open-'))?.price,price);
  }

  // Lot text shows the real remaining volume, even when it is finer than the lot step.
  assert.equal(formatPositionLots(0.003,0.001),'0.003'); assert.equal(formatPositionLots(1.25,0.25),'1.25');
  assert.equal(formatPositionLots(0.003,0.01),'0.003'); assert.equal(formatPositionLots(2,1),'2');

  // With no account currency known, the label uses USD (and canonical floating 12.5 - (-0.1) = +12.60 USD).
  assert.equal(overlay([position],{accountCurrency:undefined}).priceLines.find(line=>line.id.startsWith('open-'))?.labelValueText,'+12.60 USD');
});

// "Reverse" closes the position and then opens the opposite trade.
test('reverse waits for confirmed close, never opens after failed close or account change; replacement failure is distinct', async () => {
  // The opposite trade is opened only after the close has finished.
  const events:string[]=[]; let finish!:()=>void;
  const pending = reverseConfirmedPosition({close:()=>new Promise<void>(resolve=>{finish=resolve;events.push('close');}),isCurrent:()=>true,openOpposite:async()=>{events.push('open');}});
  assert.deepEqual(events,['close']); finish(); await pending; assert.deepEqual(events,['close','open']);

  // A failed close, or an account change during the close, means no new trade is opened.
  let opened=0;
  await assert.rejects(reverseConfirmedPosition({close:async()=>{throw new Error('close rejected');},isCurrent:()=>true,openOpposite:async()=>{opened++;}}),/close rejected/);
  await reverseConfirmedPosition({close:async()=>{},isCurrent:()=>false,openOpposite:async()=>{opened++;}});
  assert.equal(opened,0);

  // If the close worked but the new trade failed, the error says so clearly (the position is
  // closed, the replacement failed and why).
  await assert.rejects(reverseConfirmedPosition({close:async()=>{},isCurrent:()=>true,openOpposite:async()=>{throw new Error('insufficient margin');}}),/Position closed.*replacement.*insufficient margin/);
});

// SL/TP change rules. For a buy, the "liquidation price" (the price it would close at) is the bid.
// The stops level is the minimum distance from that price; the freeze level is a zone near the
// price where levels may not be changed.
test('broker stop/freeze rules use liquidation price, accept profitable SL, tick snapping, preserve unchanged other level', () => {
  // A valid move of a buy's SL to above the entry (a profitable SL is allowed).
  const base = {side:'buy' as const,role:'sl' as const,previous:1.09,proposed:1.101,marketPrice:1.102,tickSize:0.00001,point:0.00001,stopsLevel:50,freezeLevel:20};
  assert.equal(validatePositionLevelChange(base),null);

  // Errors: too close to the price, on the wrong side of the price, not on a tick step, and
  // removing an SL that is inside the freeze zone.
  assert.match(validatePositionLevelChange({...base,proposed:1.1019})!,/distance/);
  assert.match(validatePositionLevelChange({...base,proposed:1.103})!,/wrong side/);
  assert.match(validatePositionLevelChange({...base,proposed:1.101001})!,/tick size/);
  assert.match(validatePositionLevelChange({...base,previous:1.1019,proposed:0})!,/freeze/);

  // No error for an unchanged level, for removing the SL (zero), or for a valid sell SL.
  assert.equal(validatePositionLevelChange({...base,proposed:base.previous}),null);
  assert.equal(validatePositionLevelChange({...base,proposed:0}),null);
  assert.equal(validatePositionLevelChange({...base,side:'sell',previous:1.11,proposed:1.103}),null);
});

// Undated quotes (no timestamp field at all) stream live because callers such
// as the chart overlay builder only pass them from the current tick, but an
// explicit zero or stale timestamp is never fresh: the label falls back to
// the server snapshot instead of projecting live.
test('P/L streams undated quotes live and ignores explicit zero or stale timestamps', () => {
  const undated = positionProfitDisplay(position,{bid:1.102,ask:1.103},10_100);
  assert.equal(undated.estimated,true);
  assert.ok(Math.abs(undated.value! - 25.45) < 1e-8);
  assert.deepEqual(positionProfitDisplay(position,{bid:1.102,ask:1.103,lastReceivedAt:0},10_100),{value:12.6,estimated:false});
  assert.deepEqual(positionProfitDisplay(position,{bid:1.102,ask:1.103,lastReceivedAt:1_000},100_000),{value:12.6,estimated:false});
  // A fresh alternate timestamp field wins over an explicit zero in another field.
  const alternateField = positionProfitDisplay(position,{bid:1.102,ask:1.103,lastReceivedAt:0,feedTickAt:10_000},10_100);
  assert.equal(alternateField.estimated,true);
  assert.ok(Math.abs(alternateField.value! - 25.45) < 1e-8);
});

// A stale snapshot price paired with refreshed profit must not inflate the
// chart factor: with an explicit contract size the factor is bounded to
// +/-25% of the theoretical converted factor.
test('P/L calibration outside +/-25% of theoretical falls back to theoretical', () => {
  const stalePair = {...position, volume:0.1, contractSize:100000, openPrice:1.1, currentPrice:1.1001, pnl:100, swap:0, commission:0};
  const result = positionProfitDisplay(stalePair,{bid:1.101,ask:1.1012,lastReceivedAt:10_000},10_100,'USD');
  // Theoretical 10,000: 100 + (1.101 - 1.1001) * 10,000 = 109 (never ~1000).
  assert.ok(Math.abs(result.value! - 109) < 1e-8);
  assert.equal(result.estimated,true);
});

// An unpaired `'pnl'` fast-path snapshot (profit refreshed, priceTimeMsc
// cleared) skips calibration entirely and streams from the theoretical factor.
test('P/L skips calibration for unpaired pnl snapshots', () => {
  const base = {...position, volume:0.1, contractSize:100000, openPrice:1.1, currentPrice:1.101, pnl:11, swap:0, commission:0};
  const quote = {bid:1.102,ask:1.1022,lastReceivedAt:10_000};
  const paired = positionProfitDisplay({...base,updateKind:'pnl',priceTimeMsc:486},quote,10_100,'USD');
  assert.ok(Math.abs(paired.value! - 22) < 1e-8);
  const unpaired = positionProfitDisplay({...base,updateKind:'pnl'},quote,10_100,'USD');
  assert.ok(Math.abs(unpaired.value! - 20) < 1e-8);
});
