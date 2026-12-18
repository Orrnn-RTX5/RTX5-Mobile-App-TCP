'use strict';

/**
 * Build-time Babel plugin that minifies embedded WebView HTML, CSS, and JS
 * template/string literals via `esbuild` during Metro production bundling
 * (or whenever `RTX5_MINIFY_WEBVIEW_STRINGS=1`).
 *
 * Design guarantees:
 * - Only touches explicitly allow-listed WebView script/HTML source files.
 * - Preserves all `${expr}` interpolations via verified placeholder tokens
 *   (statement-position interpolations use a non-mergeable `try{...}catch(_rtx5e){}`
 *   sentinel; expression/string interpolations use an opaque identifier token).
 * - Uses `minifyIdentifiers: false` so every WebView global/window hook, bridge
 *   entry point, and dynamic debug contract stays byte-for-byte compatible.
 * - Forces `charset: 'ascii'` and asserts 100% pure ASCII output so Hermes
 *   retains every WebView payload as 1-byte ASCII instead of 2-byte UTF-16.
 * - Prepends `<!--RTX5_PRECOMPACTED-->` to minified HTML documents so runtime
 *   `compactWebViewHtml()` returns immediately in O(1) with zero allocation.
 * - Falls back cleanly per block if `esbuild` ever rejects an unexpected syntax
 *   form, ensuring production builds can never fail.
 */

let esbuild = null;
try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  esbuild = require('esbuild');
} catch (_err) {
  esbuild = null;
}

const PRECOMPACTED_MARKER = '<!--RTX5_PRECOMPACTED-->';
const MIN_JS_STRING_LENGTH = 256;
const MIN_HTML_STRING_LENGTH = 512;
const NON_ASCII_RE = /[^\x00-\x7F]/;

const HTML_TARGET_PATTERNS = [
  /(?:^|\/)ChartWebViewHtml\.ts$/,
  /(?:^|\/)LiveChartPreview\.native\.tsx$/,
];

const JS_TARGET_PATTERNS = [
  /(?:^|\/)enhancedDrawingToolsString\.ts$/,
  /(?:^|\/)positionControlsScript\.ts$/,
  /(?:^|\/)liveChartPreview[A-Za-z0-9]*Script\.ts$/,
  /(?:^|\/)customCandlestickSeries(?:WebView)?\.ts$/,
  /(?:^|\/)customVolumeSeries(?:WebView)?\.ts$/,
  /(?:^|\/)mt5PriceScaleGesture\.ts$/,
  /(?:^|\/)backendPrice\.ts$/,
  /(?:^|\/)drawingTools\/runtime\/[A-Za-z0-9]+Runtime\.ts$/,
];

const NON_STATEMENT_AFTER_CHARS = new Set([
  ',', ';', ')', ']', ':', '?', '.', '+', '-', '*', '/', '%', '&', '|', '^', '=', '!', '<', '>',
]);

function normalizeFilename(filename) {
  if (typeof filename !== 'string' || filename.length === 0) return '';
  return filename.replace(/\\/g, '/');
}

function classifyTargetFile(filename) {
  const normalized = normalizeFilename(filename);
  if (!normalized) return null;
  for (let i = 0; i < HTML_TARGET_PATTERNS.length; i += 1) {
    if (HTML_TARGET_PATTERNS[i].test(normalized)) {
      return 'html';
    }
  }
  for (let i = 0; i < JS_TARGET_PATTERNS.length; i += 1) {
    if (JS_TARGET_PATTERNS[i].test(normalized)) {
      return 'js';
    }
  }
  return null;
}

function isMinificationEnabled(opts) {
  if (opts && opts.force === true) return true;
  if (opts && opts.force === false) return false;
  if (process.env.RTX5_MINIFY_WEBVIEW_STRINGS === '0') return false;
  if (process.env.RTX5_MINIFY_WEBVIEW_STRINGS === '1') return true;
  if (process.env.JEST_WORKER_ID || process.env.VITEST || process.env.NODE_ENV === 'test') {
    return false;
  }
  return process.env.NODE_ENV === 'production';
}

function escapeForTemplateRaw(cooked) {
  return cooked
    .replace(/\\/g, '\\\\')
    .replace(/`/g, '\\`')
    .replace(/\$\{/g, '\\${')
    .replace(/\r/g, '\\r');
}

function isStringRawTag(tagNode) {
  return (
    tagNode &&
    tagNode.type === 'MemberExpression' &&
    !tagNode.computed &&
    tagNode.object &&
    tagNode.object.type === 'Identifier' &&
    tagNode.object.name === 'String' &&
    tagNode.property &&
    tagNode.property.type === 'Identifier' &&
    tagNode.property.name === 'raw'
  );
}

// Mirrors `compactInlineJs` in `compactWebViewHtml.ts` for zero-risk build fallback.
function scanLineTailState(line) {
  let quote = '';
  let escaped = false;
  let inBlock = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    const next = line[i + 1];
    if (inBlock) {
      if (ch === '*' && next === '/') {
        inBlock = false;
        i += 1;
      }
      continue;
    }
    if (quote !== '') {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === quote) quote = '';
      continue;
    }
    if (ch === '/' && next === '/') break;
    if (ch === '/' && next === '*') {
      inBlock = true;
      i += 1;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') quote = ch;
  }
  return { templateOpen: quote === '`', blockCommentOpen: inBlock };
}

function scanTemplateBackticks(line, depth) {
  let current = depth;
  let escaped = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      continue;
    }
    if (ch === '`') {
      current = current > 0 ? 0 : 1;
    }
  }
  return current;
}

function fallbackCompactInlineJs(code) {
  const lines = code.split(/\r?\n/);
  const out = [];
  let inBlockComment = false;
  let templateDepth = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i];
    if (templateDepth > 0) {
      out.push(rawLine);
      templateDepth = scanTemplateBackticks(rawLine, templateDepth);
      continue;
    }
    const trimmed = rawLine.trim();
    if (inBlockComment) {
      const endIdx = trimmed.indexOf('*/');
      if (endIdx === -1) continue;
      inBlockComment = false;
      const remainder = trimmed.slice(endIdx + 2).trim();
      if (remainder.length > 0 && !remainder.startsWith('//')) {
        out.push(remainder);
        const tail = scanLineTailState(remainder);
        templateDepth = tail.templateOpen ? 1 : 0;
        inBlockComment = tail.blockCommentOpen;
      }
      continue;
    }
    if (trimmed.length === 0 || trimmed.startsWith('//')) continue;
    if (trimmed.startsWith('/*')) {
      const endIdx = trimmed.indexOf('*/', 2);
      if (endIdx === -1) {
        inBlockComment = true;
        continue;
      }
      const remainder = trimmed.slice(endIdx + 2).trim();
      if (remainder.length === 0 || remainder.startsWith('//')) continue;
      out.push(remainder);
      const tail = scanLineTailState(remainder);
      templateDepth = tail.templateOpen ? 1 : 0;
      inBlockComment = tail.blockCommentOpen;
      continue;
    }
    out.push(trimmed);
    const tail = scanLineTailState(trimmed);
    templateDepth = tail.templateOpen ? 1 : 0;
    inBlockComment = tail.blockCommentOpen;
  }
  return out.join('\n');
}

function fallbackCompactInlineCss(css) {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join('\n');
}

/**
 * Inspects the tail of `str` ignoring blank lines, `//...` full-line comments,
 * and trailing block comments to find the last significant code character.
 */
function lastNonCommentCodeChar(str) {
  let s = str.replace(/[ \t\r\n]+$/g, '');
  let changed = true;
  while (changed && s.length > 0) {
    changed = false;
    if (s.endsWith('*/')) {
      const openIdx = s.lastIndexOf('/*');
      if (openIdx !== -1) {
        s = s.slice(0, openIdx).replace(/[ \t\r\n]+$/g, '');
        changed = true;
        continue;
      }
    }
    const lastNl = s.lastIndexOf('\n');
    const tailLine = s.slice(lastNl + 1).trim();
    if (tailLine.startsWith('//')) {
      s = (lastNl === -1 ? '' : s.slice(0, lastNl)).replace(/[ \t\r\n]+$/g, '');
      changed = true;
    }
  }
  return s.length > 0 ? s[s.length - 1] : '';
}

/**
 * Inspects the head of `str` ignoring blank lines, `//...` comments,
 * and leading block comments to find the first significant code character.
 */
function firstNonCommentCodeChar(str) {
  let s = str.replace(/^[ \t\r\n]+/g, '');
  let changed = true;
  while (changed && s.length > 0) {
    changed = false;
    if (s.startsWith('//')) {
      const nlIdx = s.indexOf('\n');
      s = nlIdx === -1 ? '' : s.slice(nlIdx + 1).replace(/^[ \t\r\n]+/g, '');
      changed = true;
      continue;
    }
    if (s.startsWith('/*')) {
      const closeIdx = s.indexOf('*/', 2);
      if (closeIdx !== -1) {
        s = s.slice(closeIdx + 2).replace(/^[ \t\r\n]+/g, '');
        changed = true;
      }
    }
  }
  return s.length > 0 ? s[0] : '';
}

function classifyJsInterpolations(quasis) {
  const kinds = new Array(Math.max(0, quasis.length - 1));
  for (let i = 0; i < kinds.length; i += 1) {
    const prev = quasis[i];
    const next = quasis[i + 1];
    const isOwnLineBefore = /(?:^|\n)[ \t]*$/.test(prev);
    const isOwnLineAfter = /^[ \t]*(?:\r?\n|$)/.test(next);
    const prevChar = lastNonCommentCodeChar(prev);
    const nextChar = firstNonCommentCodeChar(next);
    const prevWasStmt = i > 0 && kinds[i - 1] === 'stmt' && /^\s*$/.test(prev);
    const validPrev =
      prevChar === '' ||
      prevChar === ';' ||
      prevChar === '{' ||
      prevChar === '}' ||
      prevWasStmt;
    const validNext = nextChar === '' || !NON_STATEMENT_AFTER_CHARS.has(nextChar);
    kinds[i] = isOwnLineBefore && isOwnLineAfter && validPrev && validNext ? 'stmt' : 'expr';
  }
  return kinds;
}

/**
 * Minifies an array of JS template quasis (`quasis.length === exprCount + 1`)
 * using `esbuild.transformSync` while preserving every interpolation slot.
 * Returns `{ quasis: string[], usedEsbuild: boolean }` or `null` if aborted.
 */
function minifyJsTemplateQuasis(quasis, options) {
  const forbidClosingScriptTag = Boolean(options && options.forbidClosingScriptTag);
  const exprCount = quasis.length - 1;

  if (!esbuild) {
    return null;
  }

  const kinds = classifyJsInterpolations(quasis);
  const tokens = new Array(exprCount);
  for (let i = 0; i < exprCount; i += 1) {
    tokens[i] =
      kinds[i] === 'stmt'
        ? `try{__RTX5_STMT_${i}__()}catch(_rtx5e){}`
        : `__RTX5_TPL_${i}__`;
  }

  // Ensure zero placeholder collisions with source text.
  for (let q = 0; q < quasis.length; q += 1) {
    if (quasis[q].includes('__RTX5_TPL_') || quasis[q].includes('__RTX5_STMT_')) {
      return null;
    }
  }

  let assembled = quasis[0];
  for (let i = 0; i < exprCount; i += 1) {
    assembled += tokens[i] + quasis[i + 1];
  }

  let transformed;
  try {
    transformed = esbuild.transformSync(assembled, {
      loader: 'js',
      minifyWhitespace: true,
      minifySyntax: true,
      minifyIdentifiers: false,
      target: 'es2016',
      charset: 'ascii',
    });
  } catch (_err) {
    return null;
  }

  const output = transformed && typeof transformed.code === 'string' ? transformed.code.trim() : '';
  if (!output && assembled.trim().length > 0) {
    return null;
  }
  if (NON_ASCII_RE.test(output)) {
    return null;
  }
  if (forbidClosingScriptTag && /<\/script/i.test(output)) {
    return null;
  }

  // Verify every placeholder token survived exactly once in strict ascending order.
  const outQuasis = new Array(quasis.length);
  let cursor = 0;
  for (let i = 0; i < exprCount; i += 1) {
    const token = tokens[i];
    const idx = output.indexOf(token, cursor);
    if (idx === -1) {
      return null;
    }
    if (output.indexOf(token, idx + token.length) !== -1) {
      return null;
    }
    let chunk = output.slice(cursor, idx);
    if (i > 0 && kinds[i - 1] === 'stmt') {
      chunk = `\n;\n${chunk}`;
    }
    if (kinds[i] === 'stmt' && chunk.length > 0 && !chunk.endsWith('\n')) {
      chunk += '\n';
    }
    outQuasis[i] = chunk;
    cursor = idx + token.length;
  }

  let tail = output.slice(cursor);
  if (exprCount > 0 && kinds[exprCount - 1] === 'stmt') {
    tail = `\n;\n${tail}`;
  }
  outQuasis[exprCount] = tail;

  for (let i = 0; i < outQuasis.length; i += 1) {
    if (NON_ASCII_RE.test(outQuasis[i])) {
      return null;
    }
  }

  return { quasis: outQuasis, usedEsbuild: true };
}

function minifyHtmlMarkupChunk(markup) {
  return markup
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/>\s+</g, '><')
    .replace(/>\s+(__RTX5_HTML_TPL_\d+__)/g, '>$1')
    .replace(/(__RTX5_HTML_TPL_\d+__)\s+</g, '$1<');
}

function minifyStyleBlock(css) {
  const tokenMatches = [...css.matchAll(/__RTX5_HTML_TPL_(\d+)__/g)];
  if (esbuild) {
    try {
      const transformed = esbuild.transformSync(css, {
        loader: 'css',
        minify: true,
        charset: 'ascii',
      });
      const out = transformed && typeof transformed.code === 'string' ? transformed.code.trim() : '';
      if (!NON_ASCII_RE.test(out)) {
        let cursor = 0;
        let allIntact = true;
        for (let i = 0; i < tokenMatches.length; i += 1) {
          const tok = tokenMatches[i][0];
          const idx = out.indexOf(tok, cursor);
          if (idx === -1 || out.indexOf(tok, idx + tok.length) !== -1) {
            allIntact = false;
            break;
          }
          cursor = idx + tok.length;
        }
        if (allIntact) {
          return out;
        }
      }
    } catch (_err) {
      // Fall through to compactInlineCss fallback.
    }
  }
  return fallbackCompactInlineCss(css);
}

function minifyScriptBlock(js, attrs) {
  if (/\bsrc\s*=/i.test(attrs)) {
    return js;
  }
  const trimmed = js.trim();
  if (trimmed.length === 0) {
    return '';
  }
  if (/^__RTX5_HTML_TPL_\d+__$/.test(trimmed)) {
    return trimmed;
  }

  // Split script body on HTML-level template placeholders.
  const subQuasis = [];
  const subIds = [];
  const tokenRe = /__RTX5_HTML_TPL_(\d+)__/g;
  let lastIdx = 0;
  let match;
  while ((match = tokenRe.exec(js)) !== null) {
    subQuasis.push(js.slice(lastIdx, match.index));
    subIds.push(match[1]);
    lastIdx = match.index + match[0].length;
  }
  subQuasis.push(js.slice(lastIdx));

  const minified = minifyJsTemplateQuasis(subQuasis, { forbidClosingScriptTag: true });
  if (minified) {
    let rebuilt = minified.quasis[0];
    for (let i = 0; i < subIds.length; i += 1) {
      rebuilt += `__RTX5_HTML_TPL_${subIds[i]}__` + minified.quasis[i + 1];
    }
    return rebuilt;
  }

  // Per-block safe fallback if esbuild could not transform this script block.
  return fallbackCompactInlineJs(js);
}

/**
 * Minifies an HTML template literal's quasis (`<style>`, `<script>`, and HTML markup),
 * prepending `<!--RTX5_PRECOMPACTED-->` so runtime `compactWebViewHtml()` runs in O(1).
 */
function minifyHtmlTemplateQuasis(quasis) {
  const exprCount = quasis.length - 1;
  for (let q = 0; q < quasis.length; q += 1) {
    if (quasis[q].includes('__RTX5_HTML_TPL_')) {
      return null;
    }
  }

  let html = quasis[0];
  for (let i = 0; i < exprCount; i += 1) {
    html += `__RTX5_HTML_TPL_${i}__` + quasis[i + 1];
  }

  const tagRe = /<(style|script)([^>]*)>([\s\S]*?)<\/\1>/gi;
  let result = '';
  let lastIndex = 0;
  let match;
  while ((match = tagRe.exec(html)) !== null) {
    result += minifyHtmlMarkupChunk(html.slice(lastIndex, match.index));
    const tagName = match[1].toLowerCase();
    const attrs = match[2] || '';
    const body = match[3] || '';
    if (tagName === 'style') {
      result += `<style${attrs}>${minifyStyleBlock(body)}</style>`;
    } else {
      result += `<script${attrs}>${minifyScriptBlock(body, attrs)}</script>`;
    }
    lastIndex = match.index + match[0].length;
  }
  result += minifyHtmlMarkupChunk(html.slice(lastIndex));
  result = `${PRECOMPACTED_MARKER}${result.trim()}`;

  if (NON_ASCII_RE.test(result)) {
    return null;
  }

  // Split back on `__RTX5_HTML_TPL_i__` and verify exact 1-to-1 survival in order.
  const outQuasis = new Array(quasis.length);
  let cursor = 0;
  for (let i = 0; i < exprCount; i += 1) {
    const token = `__RTX5_HTML_TPL_${i}__`;
    const idx = result.indexOf(token, cursor);
    if (idx === -1 || result.indexOf(token, idx + token.length) !== -1) {
      return null;
    }
    outQuasis[i] = result.slice(cursor, idx);
    cursor = idx + token.length;
  }
  outQuasis[exprCount] = result.slice(cursor);

  for (let i = 0; i < outQuasis.length; i += 1) {
    if (NON_ASCII_RE.test(outQuasis[i])) {
      return null;
    }
  }

  return { quasis: outQuasis };
}

function buildReplacementNode(t, quasis, expressions) {
  if (expressions.length === 0) {
    return t.stringLiteral(quasis[0]);
  }
  return t.templateLiteral(
    quasis.map((cooked, idx) =>
      t.templateElement(
        { raw: escapeForTemplateRaw(cooked), cooked },
        idx === quasis.length - 1,
      ),
    ),
    expressions,
  );
}

function isEligibleHtmlTemplate(quasis) {
  const joined = quasis.join('');
  if (joined.length < MIN_HTML_STRING_LENGTH) return false;
  return /<html\b/i.test(joined) && /<\/html>/i.test(joined) && /<script\b/i.test(joined);
}

function isEligibleJsTemplate(quasis, filename, parentPath) {
  const joined = quasis.join('');
  if (joined.length < MIN_JS_STRING_LENGTH) return false;
  const normalized = normalizeFilename(filename);
  if (normalized.endsWith('/backendPrice.ts')) {
    const idName =
      parentPath &&
      parentPath.isVariableDeclarator() &&
      parentPath.node.id &&
      parentPath.node.id.type === 'Identifier'
        ? parentPath.node.id.name
        : '';
    return idName === 'VALUE_BASED_PRICE_WEBVIEW_JS' || joined.includes('function formatValueBasedPrice');
  }
  if (normalized.endsWith('/mt5PriceScaleGesture.ts')) {
    const idName =
      parentPath &&
      parentPath.isVariableDeclarator() &&
      parentPath.node.id &&
      parentPath.node.id.type === 'Identifier'
        ? parentPath.node.id.name
        : '';
    return idName === 'MT5_PRICE_SCALE_GESTURE_WEBVIEW_JS' || joined.includes('function resolveMt5PriceScaleDragRange');
  }
  return true;
}

function babelPluginMinifyWebViewStrings(babel) {
  const { types: t } = babel;

  return {
    name: 'rtx5-minify-webview-strings',
    visitor: {
      TaggedTemplateExpression(path, state) {
        if (!isMinificationEnabled(state.opts)) return;
        const targetKind = classifyTargetFile(state.filename);
        if (!targetKind) return;
        if (!isStringRawTag(path.node.tag)) return;

        const quasiNode = path.node.quasi;
        const rawQuasis = quasiNode.quasis.map((q) => q.value.raw);
        const expressions = quasiNode.expressions;

        if (targetKind === 'html') {
          if (!isEligibleHtmlTemplate(rawQuasis)) return;
          const minified = minifyHtmlTemplateQuasis(rawQuasis);
          if (!minified) return;
          path.replaceWith(buildReplacementNode(t, minified.quasis, expressions));
          path.skip();
          return;
        }

        if (!isEligibleJsTemplate(rawQuasis, state.filename, path.parentPath)) return;
        const minified = minifyJsTemplateQuasis(rawQuasis);
        if (!minified) return;
        path.replaceWith(buildReplacementNode(t, minified.quasis, expressions));
        path.skip();
      },

      TemplateLiteral(path, state) {
        if (!isMinificationEnabled(state.opts)) return;
        if (path.parentPath && path.parentPath.isTaggedTemplateExpression()) return;
        const targetKind = classifyTargetFile(state.filename);
        if (!targetKind) return;

        const rawQuasis = [];
        for (let i = 0; i < path.node.quasis.length; i += 1) {
          const cooked = path.node.quasis[i].value.cooked;
          if (typeof cooked !== 'string') return;
          rawQuasis.push(cooked);
        }
        const expressions = path.node.expressions;

        if (targetKind === 'html') {
          if (!isEligibleHtmlTemplate(rawQuasis)) return;
          const minified = minifyHtmlTemplateQuasis(rawQuasis);
          if (!minified) return;
          path.replaceWith(buildReplacementNode(t, minified.quasis, expressions));
          path.skip();
          return;
        }

        if (!isEligibleJsTemplate(rawQuasis, state.filename, path.parentPath)) return;
        const minified = minifyJsTemplateQuasis(rawQuasis);
        if (!minified) return;
        path.replaceWith(buildReplacementNode(t, minified.quasis, expressions));
        path.skip();
      },

      StringLiteral(path, state) {
        if (!isMinificationEnabled(state.opts)) return;
        const targetKind = classifyTargetFile(state.filename);
        if (targetKind !== 'js') return;
        const value = path.node.value;
        if (typeof value !== 'string' || value.length < MIN_JS_STRING_LENGTH) return;
        if (!isEligibleJsTemplate([value], state.filename, path.parentPath)) return;

        const minified = minifyJsTemplateQuasis([value]);
        if (!minified) return;
        path.replaceWith(t.stringLiteral(minified.quasis[0]));
        path.skip();
      },
    },
  };
}

babelPluginMinifyWebViewStrings.PRECOMPACTED_MARKER = PRECOMPACTED_MARKER;
babelPluginMinifyWebViewStrings.classifyTargetFile = classifyTargetFile;
babelPluginMinifyWebViewStrings.minifyJsTemplateQuasis = minifyJsTemplateQuasis;
babelPluginMinifyWebViewStrings.minifyHtmlTemplateQuasis = minifyHtmlTemplateQuasis;
babelPluginMinifyWebViewStrings.isMinificationEnabled = isMinificationEnabled;

module.exports = babelPluginMinifyWebViewStrings;
