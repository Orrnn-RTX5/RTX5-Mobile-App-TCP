// ============================================================================
// FILE: src/features/trade/closePositionConfirmed.test.ts
// ============================================================================
//
// WHAT THIS FILE TESTS (in simple words):
//   Unit tests for the broker-confirmed position close flow and its mutation
//   barrier (a concurrency fence that prevents older REST refreshes from
//   re-inserting a just-closed position). Ensures open positions stay visible
//   until broker confirmation, errors keep the position, and account switches
//   prevent old results from modifying the new account.
// ============================================================================

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { beginProtectedPositionsMutation, capturePositionsMutationBarrier, canCommitUncoordinatedPositionsRead,
  invalidatePendingPositionsReads } from '../../state/positionsMutationBarrier';

// Helper that runs closePositionFlow inside an isolated VM with controllable API, session, and store mocks
function harness() {
  let current=true;let fail=false;let finish!:()=>void;
  const removed:unknown[]=[];const imports:Record<string,unknown>={
    'react-native':{Alert:{alert:()=>{}},unstable_batchedUpdates:(fn:()=>void)=>fn()},
    '../../api/positions':{positionsApi:{closePosition:()=>new Promise<void>((resolve,reject)=>{finish=()=>fail?reject(new Error('Broker rejected')):resolve();})}},
    '../../api/brokerApi':{StaleBrokerSessionError:class StaleBrokerSessionError extends Error{}},
    '../../api/account':{getAccountSummaryWithMetrics:()=>Promise.resolve({})},
    '../../api/ws/accountSocket.helpers':{extractLiveAccountMetrics:()=>null},
    '../../api/tradingErrors':{},
    '../../query/account':{getAccountSummaryQueryKey:(ns:string,login:string)=>['accountSummary',ns,login]},
    '../../utils/accountCurrency':{resolveAccountCurrencyDigits:()=>2},
    '../../query/websocket':{getLatestLiveSymbolQuotes:()=>({})},
    '../../state/providers/AppProviders':{appQueryClient:{getQueryData:()=>undefined,setQueryData:()=>{}}},
    '../../state/liveAccountState':{
      clearOptimisticCloseShield:()=>{},
      hasActiveOptimisticCloseShield:()=>false,
      markOptimisticCloseConfirmed:()=>{},
      useLiveAccountState:{getState:()=>({balance:10000,credit:0,equity:10000,margin:0,margin_free:10000,margin_level:0,floating:0,leverage:100,currency:'USD',metricFlags:{balance:true,margin_level:false},applyOptimisticCloseBalanceDelta:()=>{}})},
    },
    '../../state/tradingState':{useTradingState:{getState:()=>({account:null,setAccount:()=>{}})}},
    '../../state/positionsMapper':{isRenderablePositionSymbol:(s:string)=>Boolean(s)},
    '../../state/positionsState':{usePositionsState:{getState:()=>({positions:[],recordClosedPosition:()=>{},finishOptimisticClose:(id:unknown)=>removed.push(id)})}},
    '../../market/quoteIntegrity':{resolveSessionQuoteActionAvailability:()=>({allowed:true}),resolveClosePositionQuoteAvailability:()=>({allowed:true}),quoteActionBlockMessage:()=>'',recordBlockedPriceAction:()=>{}},
    '../../state/activeBrokerSession':{captureActiveBrokerSession:()=>({credentials:{accessToken:'mock-native-token'},session:{accountLogin:'1'}}),
      captureActiveBrokerSessionProvenance:()=>({cacheNamespace:'scope',identity:{accountLogin:'1'}}),
      getActiveBrokerSessionProvenance:()=>({cacheNamespace:'scope',identity:{accountLogin:'1'}}),
      isActiveBrokerSessionCurrent:()=>current,
      isActiveBrokerSessionProvenanceCurrent:()=>current},
    '../../query/authenticatedQueryScope':{invalidateSessionQueryRoots:()=>Promise.resolve()},
    '../../hooks/useInvestorReadOnlySession':{blockInvestorTradeAction:()=>false},
    '../bar-replay/liveOrderGuard':{assertLiveOrdersAllowed:()=>{},isLiveTradingBlockedByReplay:()=>false,REPLAY_TRADING_DISABLED_TOOLTIP:''},
    './tradeAuthPrompt':{requestOrrnnDemoTradeAuth:()=>false},
    './bulkClose':{resolveBulkCloseFeedback:()=>null,runBulkClose:async()=>({results:[],failed:0,stopError:null})},
    './livePositionMetrics':{resolveLivePositionEquityPnl:()=>0,resolveLivePositionMargin:()=>0,resolveLivePositionPnl:()=>0,resolveLivePositionPrice:()=>1.1,sumLivePositionEquityPnl:()=>0,sumLivePositionPnl:()=>0},
    './tradeFlow':{bulkModeLabel:()=>'',filterPositionsForBulk:()=>[]},
    '../../state/positionsMutationBarrier':{beginProtectedPositionsMutation},
  };

  const code=ts.transpileModule(readFileSync('src/features/trade/closePositionFlow.ts','utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const exports:any={};runInNewContext(code,{exports,require:(path:string)=>{if(!imports[path])throw new Error(path);return imports[path];}});

  return {removed,close:()=>exports.closePositionConfirmed({id:'90071992547409931234',symbol:'EURUSD'}, {quote:{bid:1.1,ask:1.2}}),finish:()=>finish(),reject:()=>{fail=true;},switchAccount:()=>{current=false;}};
}

// Verify position stays in state until the broker confirms close, then removes only that exact ticket and blocks stale reads
test('confirmed close keeps the position through pending execution, then removes only the confirmed ticket and fences old REST reads',async()=>{
  const h=harness();const read=capturePositionsMutationBarrier();const pending=h.close();
  assert.equal(h.removed.length,0);assert.equal(canCommitUncoordinatedPositionsRead(read),false);
  h.finish();await pending;assert.deepEqual(h.removed,['90071992547409931234']);
  assert.equal(canCommitUncoordinatedPositionsRead(read),false);
});

// Verify a broker rejection keeps the position open and an account switch prevents a late finish from removing it
test('failed close retains the position and a changed account cannot be modified by the old result',async()=>{
  const h=harness();h.reject();const pending=h.close();h.finish();await assert.rejects(pending,/Broker rejected/);assert.equal(h.removed.length,0);
  const changed=harness();const old=changed.close();changed.switchAccount();changed.finish();await old;assert.equal(changed.removed.length,0);
});

// Verify a confirmed socket update invalidates earlier uncoordinated REST reads while allowing newer reads
test('a confirmed structural socket update invalidates a positions read started before it',()=>{
  const snapshot=capturePositionsMutationBarrier();assert.equal(canCommitUncoordinatedPositionsRead(snapshot),true);
  invalidatePendingPositionsReads();assert.equal(canCommitUncoordinatedPositionsRead(snapshot),false);
  assert.equal(canCommitUncoordinatedPositionsRead(capturePositionsMutationBarrier()),true);
});
