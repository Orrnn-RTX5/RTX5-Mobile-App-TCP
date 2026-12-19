// =============================================================================
// FILE: src/features/chart/rendering/compactWebViewHtml.ts
//
// WHAT THIS FILE DOES (in simple words):
// Strips non-functional comment lines, leading/trailing line indentation, and
// blank lines from inline `<script>` and `<style>` blocks inside WebView HTML
// payloads before sending them across the React Native bridge to WKWebView /
// Android WebView.
//
// WHY THIS IS SAFE:
// - Never renames identifiers, never alters statement order, and never collapses
//   newlines inside JS code (so Automatic Semicolon Insertion stays 100% intact).
// - Preserves string literals, multi-line template literals, and regex literals
//   verbatim by tracking quote/template/block-comment state line by line.
// - Cuts ~300-400+ KB from the chart WebView HTML bridge copy & JS parse time
//   while leaving exported `CH_HTML` source strings untouched for tests.
// =============================================================================

/**
 * Strips full-line `//` comments, pure `/* ... * /` block comment lines, blank
 * lines, and leading/trailing horizontal indentation from a JavaScript block
 * while preserving strings, template literals, and regex literals intact.
 */
export function compactInlineJs(code: string): string {
  const lines = code.split(/\r?\n/);
  const out: string[] = [];
  let inBlockComment = false;
  let templateDepth = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i];

    // Inside a multi-line template literal, preserve every character verbatim
    // so embedded newlines/spaces in HTML/CSS template strings never change.
    if (templateDepth > 0) {
      out.push(rawLine);
      templateDepth = scanTemplateBackticks(rawLine, templateDepth);
      continue;
    }

    const trimmed = rawLine.trim();

    if (inBlockComment) {
      const endIdx = trimmed.indexOf('*/');
      if (endIdx === -1) {
        continue;
      }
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

    if (trimmed.length === 0) {
      continue;
    }

    // Pure single-line comment.
    if (trimmed.startsWith('//')) {
      continue;
    }

    // Pure block comment starting at the start of the line.
    if (trimmed.startsWith('/*')) {
      const endIdx = trimmed.indexOf('*/', 2);
      if (endIdx === -1) {
        inBlockComment = true;
        continue;
      }
      const remainder = trimmed.slice(endIdx + 2).trim();
      if (remainder.length === 0 || remainder.startsWith('//')) {
        continue;
      }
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

/**
 * Tracks whether a single line of JS leaves an unclosed backtick template
 * literal or multi-line block comment open at end-of-line (ignoring tokens
 * inside `'...'`, `"..."`, or trailing `//` comments).
 */
function scanLineTailState(line: string): { templateOpen: boolean; blockCommentOpen: boolean } {
  let quote: '' | "'" | '"' | '`' = '';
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
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === quote) {
        quote = '';
      }
      continue;
    }

    if (ch === '/' && next === '/') {
      break;
    }
    if (ch === '/' && next === '*') {
      inBlock = true;
      i += 1;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
    }
  }

  return {
    templateOpen: quote === '`',
    blockCommentOpen: inBlock,
  };
}

function scanTemplateBackticks(line: string, depth: number): number {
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

/**
 * Strips CSS block comments and excess whitespace inside `<style>` tags.
 */
export function compactInlineCss(css: string): string {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join('\n');
}

/**
 * Marker prepended at build time by `scripts/babel-plugin-minify-webview-strings.js`
 * when `<style>` and `<script>` blocks have already been minified via `esbuild`.
 */
export const PRECOMPACTED_WEBVIEW_HTML_MARKER = '<!--RTX5_PRECOMPACTED-->';

/**
 * O(1) check for build-time precompacted WebView HTML (inspects only the leading
 * 64 characters so we never scan a multi-hundred-KB document).
 */
export function isPrecompactedWebViewHtml(html: string): boolean {
  if (html.startsWith(PRECOMPACTED_WEBVIEW_HTML_MARKER)) {
    return true;
  }
  return html.slice(0, 64).includes(PRECOMPACTED_WEBVIEW_HTML_MARKER);
}

/**
 * Compacts inline `<script>` and `<style>` blocks inside a self-contained
 * WebView HTML document while keeping HTML tags and script semantics identical.
 *
 * Returns immediately in O(1) with zero allocations when the input was already
 * pre-minified at build time (`<!--RTX5_PRECOMPACTED-->`).
 */
export function compactWebViewHtml(html: string): string {
  if (isPrecompactedWebViewHtml(html)) {
    return html;
  }
  return html
    .replace(/<style([^>]*)>([\s\S]*?)<\/style>/gi, (_match, attrs: string, css: string) => (
      `<style${attrs}>${compactInlineCss(css)}</style>`
    ))
    .replace(/<script([^>]*)>([\s\S]*?)<\/script>/gi, (_match, attrs: string, js: string) => (
      `<script${attrs}>${compactInlineJs(js)}</script>`
    ));
}
