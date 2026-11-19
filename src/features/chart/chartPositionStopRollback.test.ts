// =============================================================================
// FILE: chartPositionStopRollback.test.ts
//
// Test for what happens after the user drags the SL or TP line of an open position on the chart
// and the change is finished or cancelled. SL/TP = stop loss / take profit. While dragging, the
// chart shows a "preview" price. When the drag is settled, the preview is removed and the SL/TP
// panel is filled again from the broker's real levels. A newer drag must never be wiped by an
// older one finishing. How it checks: it parses ChartScreen.native.tsx with the TypeScript
// compiler, copies out the real clear-preview callback, compiles it and runs it in a sandbox with
// fake state. It records the panel setter calls and checks them.
// =============================================================================

// Test tools, file reading, a sandbox runner, the TypeScript compiler, and the real drag key
// parser and symbol helper that the copied code needs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { parseChartPositionStopDragKey } from './chartOverlays/positionStopDragKeys';
import { normalizeChartOverlaySymbol } from './chartOverlays/symbolUtils';

// The whole check is one test.
test('settled/cancelled stop previews restore the selected native panel from broker levels and never overwrite a newer drag',()=>{
  // Parse the Chart screen and find the clear-preview callback (the function given to its hook).
  const source=readFileSync('src/features/chart/ChartScreen.native.tsx','utf8');
  const tree=ts.createSourceFile('chart.tsx',source,ts.ScriptTarget.ESNext,true,ts.ScriptKind.TSX);
  let callback='';
  function visit(node:ts.Node){
    if(ts.isVariableDeclaration(node)&&ts.isIdentifier(node.name)&&node.name.text==='clearChartPositionStopDragPreview'
      &&node.initializer&&ts.isCallExpression(node.initializer))callback=node.initializer.arguments[0].getText(tree);

    ts.forEachChild(node,visit);
  }

  visit(tree);assert.ok(callback);

  // Fake state: one SL drag preview at 1.101 for position 81, the broker's levels for position 81
  // (no SL yet, TP 1.12), and position 81 selected in the panel. Panel setter calls are recorded.
  const preview:any={current:{'position-stop:sl:81':1.101}};const calls:any[]=[];let values:any={...preview.current};
  let position:any={id:'81',symbol:'EURUSD',sl:0,tp:1.12};const selection={current:{id:'81',symbol:'EURUSD'}};

  // Compile the callback and run it with the fake state and setters.
  const exports:any={};runInNewContext(ts.transpileModule(`exports.clear=${callback};`,{compilerOptions:{target:ts.ScriptTarget.ES2022}}).outputText,{
    exports,chartPositionStopPreviewValuesRef:preview,chartPositionStopSelectionRef:selection,parseChartPositionStopDragKey,normalizeChartOverlaySymbol,
    usePositionsState:{getState:()=>({positions:[position]})},setChartPositionStopDragPreviews:(fn:Function)=>{values=fn(values);},
    setChartTradeSlPrice:(value:number)=>calls.push(['slPrice',value]),setChartTradeSlEnabled:(value:boolean)=>calls.push(['slEnabled',value]),
    setChartTradeTpPrice:(value:number)=>calls.push(['tpPrice',value]),setChartTradeTpEnabled:(value:boolean)=>calls.push(['tpEnabled',value]),
  });

  // Clearing the matching preview: the panel SL goes back to the broker's value (no SL, so off),
  // the preview is removed, and the TP is not touched.
  exports.clear('position-stop:sl:81',1.101);assert.deepEqual(calls,[['slPrice',0],['slEnabled',false]]);
  assert.equal(values['position-stop:sl:81'],undefined);assert.equal(position.tp,1.12);

  // Now a newer drag shows 1.102 and the broker has SL 1.101. Clearing for the old price 1.101
  // changes nothing, because a newer drag is in progress.
  calls.length=0;values={'position-stop:sl:81':1.102};preview.current={...values};position.sl=1.101;
  exports.clear('position-stop:sl:81',1.101);assert.equal(calls.length,0);assert.equal(values['position-stop:sl:81'],1.102);

  // Clearing for the current price 1.102 restores the panel from the broker's SL (1.101, on).
  exports.clear('position-stop:sl:81',1.102);assert.deepEqual(calls,[['slPrice',1.101],['slEnabled',true]]);

  // When another position is selected in the panel, clearing position 81's preview does not change
  // the panel.
  calls.length=0;selection.current.id='82';exports.clear('position-stop:sl:81');assert.equal(calls.length,0);
});
