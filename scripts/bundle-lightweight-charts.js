/**
 * FILE: scripts/bundle-lightweight-charts.js
 *
 * WHAT THIS SCRIPT DOES (in simple words):
 *   Reads the production browser bundle of `lightweight-charts` from
 *   `node_modules` and wraps it as an exported TypeScript string constant inside
 *   `src/features/chart/rendering/lightweightChartsBundle.ts`.
 *   Because our candlestick chart runs inside a React Native WebView (an
 *   embedded offline browser view), storing the library as a JS string lets the
 *   app inject it offline without needing an internet CDN download.
 *
 * HOW TO RUN IT / WHEN IT RUNS:
 *   - Automatically runs after every `npm install` via `package.json` `postinstall`.
 *   - Manually via: npm run bundle:charts  (or: node scripts/bundle-lightweight-charts.js)
 */

const fs = require('fs');
const path = require('path');

// Step 1: Resolve the compiled TradingView lightweight-charts file and the generated TS target file.
const SOURCE = path.resolve(
  __dirname,
  '..',
  'node_modules',
  'lightweight-charts',
  'dist',
  'lightweight-charts.standalone.production.js',
);

const TARGET = path.resolve(
  __dirname,
  '..',
  'src',
  'features',
  'chart',
  'rendering',
  'lightweightChartsBundle.ts',
);

// Exit gracefully if dependencies have not been installed yet.
if (!fs.existsSync(SOURCE)) {
  console.warn('[bundle-lightweight-charts] lightweight-charts not installed yet — skipping.');
  process.exit(0);
}

// Step 2: Read the library source and parse its version number from the top banner comment.
let src = fs.readFileSync(SOURCE, 'utf8');

// Extract the version from the source banner comment
const versionMatch = src.match(/Lightweight Charts[™]?\s+v([\d.]+)/);
const version = versionMatch ? versionMatch[1] : 'unknown';

// Patch 1: Allow free leftward panning even past the last 2 candles so candles
// can scroll completely off the left edge of the screen without snapping back,
// while still remaining smoothly pullable back from the left toward the right.
const MAX_RIGHT_OFFSET_TARGET =
  'dd(){return this.yn.fixRightEdge?0:this.P_/this.oc-Math.min(2,this.qu.length,this.P_/this.oc)}';
const MAX_RIGHT_OFFSET_REPLACEMENT =
  'dd(){return this.yn.fixRightEdge?0:Math.max(this.P_/this.oc*3,this.P_/this.oc+60)}';

// Patch 2: When all candles are panned off the left edge of the screen, fall
// back to the last bar for `_internal_firstBar()` so `firstValue()`,
// `priceToCoordinate()`, the right price axis, and the live price line stay
// completely intact and never throw `Value is null`. Uses ES2017-safe null
// checking (no `??`) for older Android 7-10 System WebViews (Chrome < 80).
const FIRST_BAR_TARGET =
  'Oa(){const t=this.Qt().Bt().Ae();if(null===t)return null;const i=t.Fa();return this.qt.Hn(i,1)}';
const FIRST_BAR_REPLACEMENT =
  'Oa(){const t=this.Qt().Bt().Ae();if(null===t)return null;const i=t.Fa();const n=this.qt.Hn(i,1);return null!==n&&void 0!==n?n:this.qt.kh()}';

// Patch 3 (iOS WKWebView scroll-stuck fix):
// Upstream Lightweight Charts v5.3.0 `MouseEventHandler` binds only `touchmove`
// and `touchend` on `documentElement`, and its `touchcancel` listener on the
// target only clears the long-tap timeout (`Sp()`). On iOS WKWebView, any
// `touchcancel` (system gesture, edge swipe, gesture handoff) or swallowed
// `touchend` permanently leaves `_activeTouchId` (`this.ep`) non-null and/or
// `_startPinchMiddlePoint` (`this.Jf`) non-null, causing every subsequent
// `touchstart`/`touchmove` to early-return and permanently freezing chart scroll.
// Add `_rtx5CancelTouch(t)` to cleanly unwind touch/pinch/scroll state on
// `touchcancel`, bind it on both target and `documentElement`, and self-heal a
// stranded `_activeTouchId` whenever a fresh single-finger `touchstart` arrives.
const TOUCH_START_TARGET =
  'Fp(t){if(null!==this.ep)return;const i=t.changedTouches[0];this.ep=i.identifier,this.sp=In(t);const n=this.Mp.ownerDocument.documentElement;this.jf=!1,this.Uf=!1,this.ip=!1,this.Hf=Dn(i),this.Xf&&(this.Xf(),this.Xf=null);{const i=this.Tp.bind(this),s=this.Ap.bind(this);this.Xf=()=>{n.removeEventListener("touchmove",i),n.removeEventListener("touchend",s)},n.addEventListener("touchmove",i,{passive:!1}),n.addEventListener("touchend",s,{passive:!1}),this.Sp(),this.Nf=setTimeout(this.Wp.bind(this,t),240)}const s=this._p(t,i);this.dp(s,this.pp.Hp),this.Lf||(this.zf=0,this.Lf=setTimeout(this.vp.bind(this),500),this.Of=Dn(i))}';
const TOUCH_START_REPLACEMENT =
  '_rtx5CancelTouch(t){this.Sp(),this.Jp();if(null===this.ep)return;const i=t&&t.touches?Vn(t.touches,this.ep):null;if(null!==i&&t.touches.length>0)return;const n=t&&t.changedTouches&&(Vn(t.changedTouches,this.ep)||t.changedTouches[0])||{clientX:0,clientY:0,pageX:0,pageY:0,screenX:0,screenY:0,target:this.Mp};this.ep=null,this.Hf=null,this.jf=!0,this.Ff=!1,this.tp=!1,this.ip=!1,this.Xf&&(this.Xf(),this.Xf=null);const s=this._p(t||{type:"touchcancel",ctrlKey:!1,altKey:!1,shiftKey:!1,metaKey:!1,view:null},n);this.dp(s,this.pp.zp)}Fp(t){if(null!==this.ep){if(!t.touches||1!==t.touches.length||null!==Vn(t.touches,this.ep))return;this._rtx5CancelTouch(t)}const i=t.changedTouches[0];if(!i)return;this.ep=i.identifier,this.sp=In(t);const n=this.Mp.ownerDocument.documentElement;this.jf=!1,this.Uf=!1,this.ip=!1,this.Hf=Dn(i),this.Xf&&(this.Xf(),this.Xf=null);{const i=this.Tp.bind(this),s=this.Ap.bind(this),e=this._rtx5CancelTouch.bind(this);this.Xf=()=>{n.removeEventListener("touchmove",i),n.removeEventListener("touchend",s),n.removeEventListener("touchcancel",e)},n.addEventListener("touchmove",i,{passive:!1}),n.addEventListener("touchend",s,{passive:!1}),n.addEventListener("touchcancel",e,{passive:!0}),this.Sp(),this.Nf=setTimeout(this.Wp.bind(this,t),240)}const s=this._p(t,i);this.dp(s,this.pp.Hp),this.Lf||(this.zf=0,this.Lf=setTimeout(this.vp.bind(this),500),this.Of=Dn(i))}';

const TOUCH_CANCEL_INIT_TARGET =
  'this.Mp.addEventListener("touchcancel",this.Sp.bind(this))';
const TOUCH_CANCEL_INIT_REPLACEMENT =
  'this.Mp.addEventListener("touchcancel",this._rtx5CancelTouch.bind(this))';

const PINCH_END_TARGET =
  'this.Mp.addEventListener("touchend",t=>{this.Xp(t.touches)})';
const PINCH_END_REPLACEMENT =
  'this.Mp.addEventListener("touchend",t=>{this.Xp(t.touches)}),this.Mp.addEventListener("touchcancel",()=>{this.Jp()})';

// Patch 4: Eliminate the 26.5°–40° horizontal thumb-swipe dead zone.
// Upstream scales horizontal offset by 0.5 so vertical webpage scrolling wins
// over horizontal panning. Inside our non-scrolling native chart WebView,
// vertical panning is already owned by ChartWebViewHtml; comparing xOffset
// directly against yOffset ensures natural thumb arcs always scroll smoothly.
const TOUCH_DRAG_ANGLE_TARGET =
  'const t=.5*s,i=e>=t&&!this.yn.Dp(),n=t>e&&!this.yn.Ip();';
const TOUCH_DRAG_ANGLE_REPLACEMENT =
  'const t=s,i=e>=t&&!this.yn.Dp(),n=t>e&&!this.yn.Ip();';

if (!src.includes(MAX_RIGHT_OFFSET_TARGET)) {
  throw new Error(
    `[bundle-lightweight-charts] Expected maxRightOffset pattern not found in lightweight-charts v${version}`,
  );
}
if (!src.includes(FIRST_BAR_TARGET)) {
  throw new Error(
    `[bundle-lightweight-charts] Expected firstBar pattern not found in lightweight-charts v${version}`,
  );
}
if (!src.includes(TOUCH_START_TARGET)) {
  throw new Error(
    `[bundle-lightweight-charts] Expected MouseEventHandler touchstart pattern not found in lightweight-charts v${version}`,
  );
}
if (!src.includes(TOUCH_CANCEL_INIT_TARGET)) {
  throw new Error(
    `[bundle-lightweight-charts] Expected MouseEventHandler touchcancel pattern not found in lightweight-charts v${version}`,
  );
}
if (!src.includes(PINCH_END_TARGET)) {
  throw new Error(
    `[bundle-lightweight-charts] Expected MouseEventHandler pinch pattern not found in lightweight-charts v${version}`,
  );
}
if (!src.includes(TOUCH_DRAG_ANGLE_TARGET)) {
  throw new Error(
    `[bundle-lightweight-charts] Expected MouseEventHandler drag angle pattern not found in lightweight-charts v${version}`,
  );
}

src = src
  .replace(MAX_RIGHT_OFFSET_TARGET, MAX_RIGHT_OFFSET_REPLACEMENT)
  .replace(FIRST_BAR_TARGET, FIRST_BAR_REPLACEMENT)
  .replace(TOUCH_START_TARGET, TOUCH_START_REPLACEMENT)
  .replace(TOUCH_CANCEL_INIT_TARGET, TOUCH_CANCEL_INIT_REPLACEMENT)
  .replace(PINCH_END_TARGET, PINCH_END_REPLACEMENT)
  .replace(TOUCH_DRAG_ANGLE_TARGET, TOUCH_DRAG_ANGLE_REPLACEMENT);

// Patch 5 (Android 7-10 System WebView Chrome < 80 compatibility):
// Lightweight Charts v5.3.0 ships optional chaining (`?.`) and nullish coalescing (`??`),
// which cause a parse-time SyntaxError on Android 7/8/9/10 WebViews (Chrome 51-79),
// rendering a completely blank chart. Downlevel ONLY functions/expressions containing
// `?.` or `??` to ES2017 via TypeScript so older Android WebViews parse cleanly while
// keeping the rest of the minified production bundle byte-identical and compact.
const downlevelEs2020ForLegacyWebView = (code) => {
  if (!code.includes('?.') && !code.includes('??') && !code.includes('...')) return code;
  let ts;
  try {
    ts = require('typescript');
  } catch {
    return code;
  }
  const sf = ts.createSourceFile('lwc.js', code, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const isFnLike = (n) =>
    ts.isFunctionDeclaration(n) ||
    ts.isFunctionExpression(n) ||
    ts.isArrowFunction(n) ||
    ts.isMethodDeclaration(n) ||
    ts.isConstructorDeclaration(n) ||
    ts.isGetAccessorDeclaration(n) ||
    ts.isSetAccessorDeclaration(n);

  // Check whether `node` contains `?.`, `??`, ES2019 optional catch binding, or ES2018 object spread/rest DIRECTLY (not solely inside a nested function).
  const isLegacyIncompatibleNode = (n) => {
    if (
      (ts.isPropertyAccessExpression(n) ||
        ts.isElementAccessExpression(n) ||
        ts.isCallExpression(n)) &&
      n.questionDotToken
    ) {
      return true;
    }
    if (
      ts.isBinaryExpression(n) &&
      (n.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken ||
        n.operatorToken.kind === ts.SyntaxKind.QuestionQuestionEqualsToken)
    ) {
      return true;
    }
    if (ts.isCatchClause(n) && !n.variableDeclaration) {
      return true;
    }
    if (ts.isSpreadAssignment(n)) {
      return true;
    }
    if (ts.isBindingElement(n) && Boolean(n.dotDotDotToken)) {
      return true;
    }
    return false;
  };

  const containsDirectEs2020Op = (root) => {
    let found = false;
    const visit = (n) => {
      if (found) return;
      if (n !== root && isFnLike(n)) return;
      if (isLegacyIncompatibleNode(n)) {
        found = true;
        return;
      }
      ts.forEachChild(n, visit);
    };
    visit(root);
    return found;
  };

  // Patch only the smallest enclosing functions/methods (excluding the giant outer IIFE)
  // or individual non-function statements that directly contain `?.` or `??` so every
  // untouched minified function (dd, Oa, _rtx5CancelTouch, etc.) stays byte-identical.
  const patches = [];
  const patchSpan = (node, wrapAsExpr) => {
    const start = node.getStart(sf);
    const end = node.getEnd();
    const raw = code.slice(start, end);
    const wrapper = wrapAsExpr ? `const __rtx5W=()=>${raw};` : `function __rtx5W(){${raw}}`;
    const out = ts.transpileModule(wrapper, {
      compilerOptions: {
        target: ts.ScriptTarget.ES2017,
        removeComments: true,
      },
    }).outputText;
    let replacement;
    if (wrapAsExpr) {
      const markerIdx = out.indexOf('const __rtx5W');
      const arrowIdx = out.indexOf('=>', markerIdx);
      replacement = out.slice(arrowIdx + 2).trim().replace(/;$/, '');
    } else {
      const markerIdx = out.indexOf('function __rtx5W()');
      const braceStart = out.indexOf('{', markerIdx);
      const braceEnd = out.lastIndexOf('}');
      replacement = out.slice(braceStart + 1, braceEnd);
    }
    replacement = replacement
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .join('\n');
    patches.push({ start, end, replacement });
  };

  const containsAnyEs2020Op = (root) => {
    let found = false;
    const visit = (n) => {
      if (found) return;
      if (isLegacyIncompatibleNode(n)) {
        found = true;
        return;
      }
      ts.forEachChild(n, visit);
    };
    visit(root);
    return found;
  };

  const collectBodies = (node) => {
    if (isFnLike(node) && node.body) {
      const bodyLen = node.body.getEnd() - node.body.getStart(sf);
      // For the outer bundle IIFE (huge > 50KB), walk its individual statements instead of reprinting all 200KB.
      if (bodyLen > 50_000 && ts.isBlock(node.body)) {
        for (const stmt of node.body.statements) {
          if (
            !ts.isFunctionDeclaration(stmt) &&
            !ts.isClassDeclaration(stmt) &&
            containsAnyEs2020Op(stmt)
          ) {
            patchSpan(stmt, false);
          } else {
            collectBodies(stmt);
          }
        }
        return;
      }
      if (containsDirectEs2020Op(node.body)) {
        if (ts.isBlock(node.body)) {
          const start = node.body.getStart(sf);
          const end = node.body.getEnd();
          const rawBody = code.slice(start, end);
          const out = ts.transpileModule(`function __rtx5W()${rawBody}`, {
            compilerOptions: {
              target: ts.ScriptTarget.ES2017,
              removeComments: true,
            },
          }).outputText;
          const markerIdx = out.indexOf('function __rtx5W()');
          const braceStart = out.indexOf('{', markerIdx);
          const braceEnd = out.lastIndexOf('}');
          const replacement = out
            .slice(braceStart, braceEnd + 1)
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter(Boolean)
            .join('\n');
          patches.push({ start, end, replacement });
        } else {
          patchSpan(node.body, true);
        }
        return;
      }
    }
    ts.forEachChild(node, collectBodies);
  };
  collectBodies(sf);

  if (patches.length === 0) return code;
  patches.sort((a, b) => b.start - a.start);
  let patched = code;
  for (const p of patches) {
    patched = patched.slice(0, p.start) + p.replacement + patched.slice(p.end);
  }
  // If TypeScript downleveling emitted `__rest(...)` for ES2018 object rest elements,
  // inject the compact ES2017-safe helper inside the bundle IIFE so it is always defined
  // without leaking any globals.
  if (/\b__rest\s*\(/.test(patched) && !/\bfunction\s+__rest\b/.test(patched)) {
    const restHelper =
      'function __rest(s,e){var t={};for(var p in s)if(Object.prototype.hasOwnProperty.call(s,p)&&e.indexOf(p)<0)t[p]=s[p];if(s!=null&&typeof Object.getOwnPropertySymbols==="function")for(var i=0,p=Object.getOwnPropertySymbols(s);i<p.length;i++)if(e.indexOf(p[i])<0&&Object.prototype.propertyIsEnumerable.call(s,p[i]))t[p[i]]=s[p[i]];return t}';
    const iifePrefix = '!function(){"use strict";';
    const iifeIdx = patched.indexOf(iifePrefix);
    if (iifeIdx !== -1) {
      patched =
        patched.slice(0, iifeIdx + iifePrefix.length) +
        restHelper +
        patched.slice(iifeIdx + iifePrefix.length);
    } else {
      patched = `${restHelper}\n${patched}`;
    }
  }
  const verifiedSf = ts.createSourceFile('lwc.patched.js', patched, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  if (containsAnyEs2020Op(verifiedSf)) {
    throw new Error(
      `[bundle-lightweight-charts] Legacy WebView AST verification found remaining ES2019/ES2020 syntax in v${version}`,
    );
  }
  return patched;
};

src = downlevelEs2020ForLegacyWebView(src);
// Per ECMAScript spec, `?.` followed by a decimal digit (e.g. `x?.5:0`) is ternary `?` + `.5`, NOT optional chaining.
if (/\?\.(?!\d)/.test(src) || src.includes('??')) {
  throw new Error(
    `[bundle-lightweight-charts] Legacy WebView downlevel left remaining ES2020 operators (?. or ??) in v${version}`,
  );
}
// Patch 6 (Hermes 1-byte ASCII RAM optimization):
// Keep LIGHTWEIGHT_CHARTS_JS 100% pure ASCII so Hermes stores CH_HTML as a
// 1-byte ASCII string instead of 2-byte UTF-16 (~3.75 MB saved on Android).
src = src
  .replace(/™/g, '(TM)')
  .replace(/[^\x00-\x7F]/g, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`);

if (/[^\x00-\x7F]/.test(src)) {
  throw new Error(
    `[bundle-lightweight-charts] Pure ASCII verification failed for v${version}`,
  );
}
// Validate that the patched standalone bundle parses cleanly as valid JS.
new Function(src);

// Step 3: Escape the JS bundle as a safe TS string literal, ending with `true;` for React Native WebView compatibility.
// Append `true;` so injectedJavaScriptBeforeContentLoaded doesn't warn
const withTrue = src + '\ntrue;';
const escaped = JSON.stringify(withTrue);

const output = [
  `// Auto-generated by scripts/bundle-lightweight-charts.js -- DO NOT EDIT`,
  `// Source: node_modules/lightweight-charts v${version}`,
  `// Regenerate: npm run bundle:charts`,
  `export const LIGHTWEIGHT_CHARTS_JS: string = ${escaped};`,
  '',
].join('\n');

// Step 4: Skip writing if the output file is already identical so Metro/IDE watchers do not needlessly reload.
// Only write if content actually changed (avoid triggering watchers on every install)
if (fs.existsSync(TARGET)) {
  const existing = fs.readFileSync(TARGET, 'utf8');
  if (existing === output) {
    console.log(`[bundle-lightweight-charts] v${version} — already up to date.`);
    process.exit(0);
  }
}

fs.writeFileSync(TARGET, output);
console.log(`[bundle-lightweight-charts] v${version} — bundled ${(src.length / 1024).toFixed(0)}KB → ${path.basename(TARGET)}`);
