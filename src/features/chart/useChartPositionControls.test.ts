// =============================================================================
// FILE: useChartPositionControls.test.ts
//
// Tests the chart position controls hook (useChartPositionControls.ts). A position is an open
// trade. On the chart each position has a line with small buttons. When the user taps one, the
// chart WebView sends a "position action" message to the app: close, add (open the same size
// again), reverse (close and open the opposite side), share, TP/SL (take profit / stop loss), or
// details. This hook checks the message and runs the action.
//
// It protects: no double close while one is running, broker errors are shown, "add" sends one
// correct order, "reverse" only opens the new trade after the close is confirmed, "share" shows a
// safe preview first and never trades, TP/SL opens the right editor or explains why it cannot,
// grouped positions can be picked one by one, and old, broken or wrong-account messages are
// ignored. Confirmation and read-only (investor) settings are respected.
//
// How it checks: it compiles the real hook file with the TypeScript compiler and runs it in a
// sandbox (node:vm). Every import is replaced by a fake that records what the hook did (orders
// sent, positions closed, sheets and alerts shown, scripts sent to the chart). React hooks are
// faked too, so the hook runs without a screen.
// =============================================================================

// Test tools, the sandbox runner, the TypeScript compiler, and real helper modules the hook uses
// (position control keys, market order payload builder, P/L text, stop-drag keys).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import * as controls from './chartPositionControls';
import { buildChartMarketOrderPayload } from './chartTradeActions';
import { formatLivePositionPnl } from '../trade/livePositionMetrics';
import { parseChartPositionStopDragKey } from './chartOverlays/positionStopDragKeys';
import { getRegisteredConversionQuotes } from '../../utils/currencyConversion';

// Waits one turn of the event loop so started async work can finish.
const tick = () => new Promise<void>(resolve => setImmediate(resolve));

// Builds one test setup: a sample position, fake app services, the compiled hook, and helper
// functions to send actions and change the fake state. Each test makes a fresh one.
function harness() {
  // A sample open buy position: ticket 81 on EURUSD, 0.003 lots, with SL and TP set. The scope
  // ties chart messages to one account session, symbol, data and chart build.
  const position = {id:'81',symbol:'EURUSD',side:'buy' as const,volume:0.003,openPrice:1.1,currentPrice:1.101,pnl:3,swap:0,sl:1.09,tp:1.12,openTime:'2026-10-14T00:00:00Z'};
  const scope = {sessionScope:'broker/server/account',symbol:'EURUSD',dataContextSig:'scoped:EURUSD:M1',chartGeneration:1};

  // Fake app state that tests can change: open positions, active session, whether position editing
  // is locked by the broker, read-only mode, and whether one-click trading is accepted.
  let positions = [position]; let activeSession = scope.sessionScope;
  let locked = false; let readonly = false; let oneClick = true;

  // What closing and ordering do. By default both succeed; tests swap them to fail or wait.
  let closeWork: () => Promise<void> = async () => { positions=[]; };
  let orderWork: () => Promise<unknown> = async () => ({status:'filled'});

  // Lists that record everything the hook does, so tests can check it afterwards.
  const submissions:unknown[]=[]; const closed:string[]=[]; const sheets:any[]=[]; const alerts:any[]=[];
  const feedback:any[]=[]; const scripts:string[]=[]; const shared:unknown[]=[]; const modified:unknown[]=[];
  const state = {get positions(){return positions;}};

  // Fake React refs & memos. Refs keep values between redraws; memos recompute when deps change.
  const refs: any[]=[]; let refIndex=0;
  const memos: { value: unknown; deps?: readonly unknown[] }[] = []; let memoIndex = 0;

  // Fake modules for every import of the hook: React, alerts and share, the orders API, error
  // text, the active broker session, positions, preferences, the action sheet, read-only mode, the
  // close flow, the TP/SL editor host, broker capabilities and quote freshness. Real modules are
  // used where the logic itself matters.
  const imports: Record<string,unknown> = {
    react:{
      useCallback:(fn:unknown)=>fn,
      useEffect:()=>{},
      useMemo:(factory:()=>unknown,deps?:readonly unknown[])=>{
        const idx=memoIndex++;
        const prev=memos[idx];
        if (prev && deps && prev.deps && deps.length===prev.deps.length && deps.every((v,i)=>Object.is(v,prev.deps![i]))) {
          return prev.value;
        }
        const value=factory();
        memos[idx]={value,deps};
        return value;
      },
      useRef:(value:unknown)=>refs[refIndex++] ?? (refs[refIndex-1]={current:value}),
    },
    'react-native':{Alert:{alert:(title:string,message:string,buttons:unknown[],options:unknown)=>alerts.push({title,message,buttons,options})},Share:{share:async(value:unknown)=>{shared.push(value);}}},
    '../../api/orders':{ordersApi:{placeMarketOrder:async(payload:unknown)=>{submissions.push(payload); return orderWork();}}},
    '../../api/tradingErrors':{classifyTradingError:(e:any)=>({title:'Broker Error',message:e.message || e.response?.data?.message || 'Rejected'})},
    '../../state/activeBrokerSession':{captureActiveBrokerSession:()=>({session:{cacheNamespace:activeSession,accountLogin:'123'}})},
    '../../state/positionsState':{usePositionsState:{getState:()=>state}},
    '../../state/userPreferences':{useUserPreferences:{getState:()=>({oneClickAccepted:oneClick})}},
    '../../state/uiState':{useUIState:{getState:()=>({showChartActionSheet:(sheet:unknown)=>sheets.push(sheet),hideChartActionSheet:()=>{}})}},
    '../../state/investorReadOnlySession':{isActiveSessionInvestorReadOnly:()=>readonly,INVESTOR_READ_ONLY_MESSAGE:'Read only'},
    '../trade/closePositionFlow':{closePositionConfirmed:async(row:any)=>{closed.push(row.id); await closeWork();}},
    '../trade/tradePositionActionHostController':{showTradePositionAction:(...args:unknown[])=>{modified.push(args);return 1;},hideTradePositionActionHost:()=>{}},
    '../trade/tradeBackendCapabilities':{getActiveSltpUnavailableMessage:()=> 'This broker has not enabled position modifications.',isExistingPositionModifyBackendLocked:()=>locked},
    '../../market/quoteIntegrity':{
      resolveSessionQuoteActionAvailability:(quote:any)=>({allowed:!quote.stale,bid:quote.bid,ask:quote.ask}),
      resolveClosePositionQuoteAvailability:(quote:any)=>({allowed:Boolean(quote && Number.isFinite(quote.bid) && Number.isFinite(quote.ask)),bid:quote?.bid,ask:quote?.ask}),
      quoteActionBlockMessage:()=> 'Fresh quotes required',
    },
    './chartTradeActions':{buildChartMarketOrderPayload}, './chartPositionControls':controls,
    '../trade/livePositionMetrics':{formatLivePositionPnl},
    '../trade/modifyPositionCoordinator':{getModifyPositionTicketState:()=>({mutationInFlight:false,phase:'idle'}),subscribeModifyPositionTicket:()=>()=>{}},
    './chartOverlays/symbolUtils':{normalizeChartOverlaySymbol:(symbol:string)=>symbol},
    './chartOverlays/positionStopDragKeys':{parseChartPositionStopDragKey},
    '../../utils/currencyConversion':{getRegisteredConversionQuotes},
    '../bar-replay/liveOrderGuard':{assertLiveOrdersAllowed:()=>{}},
  };

  // Compile the hook to plain JavaScript and run it. An import with no fake fails at once.
  const code = ts.transpileModule(readFileSync('src/features/chart/useChartPositionControls.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const exports:Record<string,any>={};
  runInNewContext(code,{exports,require:(path:string)=>{if(!imports[path])throw new Error('Unmocked import '+path);return imports[path];},console});

  // The hook input: current scope, a fresh quote (bid/ask = sell/buy price), account currency,
  // price digits, volume limits, and functions to send scripts to the chart and show messages.
  const input:any={scope,active:true,quote:{bid:1.101,ask:1.102,lastReceivedAt:Date.now()},currency:'EUR',priceDigits:5,
    volumeBounds:{minVolume:0.001,maxVolume:100,stepVolume:0.001},inject:(script:string)=>scripts.push(script),feedback:(title:string,message:string)=>feedback.push({title,message})};

  // Run the hook once and keep its message handler.
  let handle = exports.useChartPositionControls(input).handle;
  let request=0;

  // Sends a position action message like the chart would, with a new request number each time. The
  // patch can change fields to build broken or old messages.
  const send=(action:string,patch:Record<string,unknown>={})=>handle({...scope,type:'CHART_POSITION_ACTION',positionId:position.id,
    positionKey:controls.positionControlKey(scope.sessionScope,position.id,position.symbol),requestId:++request,action,...patch});

  return {position,scope,input,submissions,closed,sheets,alerts,feedback,scripts,shared,modified,send,
    setClose:(fn:()=>Promise<void>)=>{closeWork=fn;},setOrder:(fn:()=>Promise<unknown>)=>{orderWork=fn;},
    setPositions:(rows:any[])=>{positions=rows;},setSession:(value:string)=>{activeSession=value;},setLocked:(value:boolean)=>{locked=value;},
    setReadonly:(value:boolean)=>{readonly=value;},setOneClick:(value:boolean)=>{oneClick=value;},

    // Runs the hook again, like a redraw, with the same refs and memo slots.
    render:()=>{refIndex=0;memoIndex=0;handle=exports.useChartPositionControls(input).handle;}};
}

// Two close taps while the first close is still running close the position only once, and the
// chart shows a "pending" state. When the broker rejects the close, the error text is shown and
// the position's controls still work.
test('native close is busy until confirmation; duplicate action is ignored, failure keeps controls and reports broker error', async()=>{
  const h=harness(); let reject!: (error:Error)=>void;
  h.setClose(()=>new Promise<void>((_,fail)=>{reject=fail;}));
  h.send('close'); h.send('close'); await tick(); assert.deepEqual(h.closed,['81']);
  assert.equal(h.scripts.some(script=>script.includes('"state":"pending"')),true);
  reject(new Error('Close rejected by broker')); await tick();
  assert.match(h.feedback[0].message,/Close rejected/);
  h.send('details'); assert.equal(h.sheets.length,1,'position stays actionable');
});

// "Add" sends exactly one new market order with the position's latest size (0.007 after a partial
// change), its symbol and side, and the account number.
test('native add submits one new order with latest remaining lots and exact broker symbol, never edits local volume', async()=>{
  const h=harness(); h.setPositions([{...h.position,volume:0.007}]);
  h.send('add'); await tick(); assert.equal(h.submissions.length,1);
  assert.deepEqual(JSON.parse(JSON.stringify(h.submissions[0])),{account_login:'123',symbol:'EURUSD',side:'buy',volume:0.007});
});

// "Reverse" asks for confirmation, then closes first. The opposite (sell) order is only sent after
// the close is confirmed. If the new order fails, the message says the position was closed but the
// replacement failed, with the broker's reason.
test('native reversal waits for the confirmed close, then submits the opposite side; failure is separately reported', async()=>{
  const h=harness(); let finish!:()=>void; h.setClose(()=>new Promise<void>(resolve=>{finish=resolve;}));
  h.send('reverse'); assert.equal(h.alerts.length,1); h.alerts[0].buttons[1].onPress(); await tick();
  assert.equal(h.submissions.length,0); finish(); await tick();
  assert.equal((h.submissions[0] as any).side,'sell');

  // Second setup: close works, but the new order is rejected for margin.
  const failure=harness(); failure.setClose(async()=>{}); failure.setOrder(async()=>{throw new Error('Margin rejected');});
  failure.send('reverse'); failure.alerts[0].buttons[1].onPress(); await tick();
  assert.match(failure.feedback[0].message,/Position closed.*replacement.*Margin rejected/);
});

// No new order is sent when the close fails, or when the user switched the chart to another symbol
// while the close was running.
test('native reversal does not submit the replacement after close rejection or scope change', async()=>{
  const h=harness(); h.setClose(async()=>{throw new Error('Close failed');}); h.send('reverse'); h.alerts[0].buttons[1].onPress(); await tick();
  assert.equal(h.submissions.length,0); assert.match(h.feedback[0].message,/Close failed/);

  // Second setup: during the close the chart switches to BTCUSD and redraws.
  const stale=harness(); stale.setClose(async()=>{stale.input.scope={...stale.scope,symbol:'BTCUSD'};stale.render();});
  stale.send('reverse'); stale.alerts[0].buttons[1].onPress(); await tick(); assert.equal(stale.submissions.length,0);
});

// When the broker error comes as a data object instead of a plain error, the real reason
// ("Insufficient margin") is still shown.
test('structured broker replacement errors preserve the actual cause after the confirmed close', async()=>{
  const h=harness();h.setClose(async()=>{});h.setOrder(async()=>{throw {response:{data:{message:'Insufficient margin'}}};});
  h.send('reverse');h.alerts[0].buttons[1].onPress();await tick();
  assert.match(h.feedback[0].message,/Position closed.*replacement.*Insufficient margin/);
});

// "Share" first shows a preview with only safe display fields (symbol, side, lots). It must not
// contain the session id, account number, tokens or links. Sharing happens only after the user
// confirms, and nothing is closed or ordered.
test('native share uses an explicit preview containing approved display fields only, never submits a trade', async()=>{
  const h=harness(); h.send('share'); await tick();
  assert.equal(h.shared.length,0); assert.match(h.alerts[0].message,/EURUSD BUY 0.003 lots/);
  assert.doesNotMatch(h.alerts[0].message,/broker\/server|123|token|https:/);
  h.alerts[0].buttons[1].onPress(); await tick(); assert.equal(h.shared.length,1);
  assert.equal(h.closed.length+h.submissions.length,0);
});

// TP and SL taps open the edit screen for ticket 81. When the broker does not allow editing
// positions, the details sheet shows the action as disabled with the reason, and a direct SL tap
// shows the reason instead of opening the editor.
test('native TP/SL opens the exact existing ticket host; capabilities and unsafe identifiers are explained and disabled', async()=>{
  const h=harness(); h.send('tp'); await tick(); h.send('sl'); await tick();
  assert.deepEqual(h.modified,[['modify','81','tp'],['modify','81','sl']]);
  h.setLocked(true); h.send('details');
  assert.equal(h.sheets[0].actions[0].disabled,true); assert.match(h.sheets[0].actions[0].subtitle,/broker.*not enabled/);
  h.send('sl'); await tick(); assert.equal(h.modified.length,2); assert.match(h.feedback[0].message,/not enabled/);
});

// The details sheet title marks the P/L (profit/loss) as "Estimated", with the account currency,
// because it is worked out on the phone from the latest quote.
test('position details identify provisional P/L after the compact chart estimate symbol is removed',()=>{
  const h=harness();h.input.quote.bid=1.102;h.send('details');
  assert.match(h.sheets[0].title,/Estimated P\/L .* EUR/);
});

// When several positions share one chart line, details lists each one. Picking the second shows
// its own sheet (SELL 0.005, ticket 82), and closing from there closes ticket 82 only.
test('native ticket selector exposes each grouped position separately and resolves latest values before acting', async()=>{
  const h=harness();h.setPositions([h.position,{...h.position,id:'82',side:'sell',volume:0.005}]);
  h.send('details',{groupPositionIds:['81','82']}); assert.equal(h.sheets[0].actions.length,2);
  h.sheets[0].actions[1].onPress(); assert.match(h.sheets[1].title,/SELL 0.005.*82/);
  h.sheets[1].actions.find((row:any)=>row.label==='Close position').onPress(); await tick();
  assert.deepEqual(h.closed,['82']);
});

// Ignored: messages from an old chart build, another session, or with a broken request number.
// Without one-click trading, close asks first, and pressing Cancel closes nothing. In read-only
// (investor) mode nothing is closed. When the active account changed, "add" sends no order.
test('native rejects stale/malformed/wrong-account intents and honors confirmation and investor preferences',async()=>{
  const h=harness(); h.send('close',{chartGeneration:0}); h.send('close',{sessionScope:'other'}); h.send('close',{requestId:NaN});
  assert.equal(h.closed.length,0);
  h.setOneClick(false);h.send('close'); assert.equal(h.alerts.length,1);h.alerts[0].buttons[0].onPress();await tick();assert.equal(h.closed.length,0);
  h.setReadonly(true);h.send('close');await tick();assert.equal(h.closed.length,0);
  const stale=harness();stale.setSession('other');stale.send('add');await tick();assert.equal(stale.submissions.length,0);
});
