/**
 * Pure-JS HTML-to-plain-text converter and HTML entity decoder for RSS/broker news.
 *
 * Designed specifically for React Native / Hermes (pure JS, zero browser DOM API dependency):
 * - Strips HTML comments and ignored elements (`script`, `style`, `noscript`, `template`,
 *   `iframe`, `object`, `embed`, `svg`, `head`) including all inner contents.
 * - Preserves readable document structure: `<br>`, `<ul>` bullet lists (`• `), `<ol>`
 *   numbered lists (`1. `, `2. `, ...), table cells (`  `) and rows (`\n`), and block
 *   paragraph boundaries (`\n\n`).
 * - Decodes named, hex (`&#x...;`), and decimal (`&#...;`) HTML entities safely.
 * - Handles double-encoded RSS HTML (e.g. `&lt;p&gt;Double &amp;nbsp; encoded&lt;/p&gt;`).
 * - Preserves literal math/comparison operators in plain text (`EUR/USD < 1.10\nUSD/JPY > 150`).
 */

import type { FormatNewsTextOptions } from './types';

const HTML_TAG_RE = /<\/?[a-z][a-z0-9-]*(?:\s[^>]*)?>|<!--[\s\S]*?-->/i;
const HTML_ENTITY_RE = /&(?:#\d+|#x[\da-f]+|[a-z][a-z0-9]+);/i;

const IGNORED_PAIRED_TAG_RE =
  /<(script|style|noscript|template|iframe|object|embed|svg|head)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;
const IGNORED_SINGLE_TAG_RE =
  /<\/?(?:script|style|noscript|template|iframe|object|embed|svg|head)\b[^>]*\/?>/gi;

const BLOCK_TAG_RE =
  /<\/?(?:address|article|aside|blockquote|dd|div|dl|dt|fieldset|figcaption|figure|footer|form|h[1-6]|header|hr|main|nav|ol|p|pre|section|table|ul)\b[^>]*>/gi;

const NAMED_HTML_ENTITIES: Readonly<Record<string, string>> = {
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  ndash: '–',
  mdash: '—',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  hellip: '…',
  bull: '•',
  copy: '©',
  reg: '®',
  trade: '™',
  euro: '€',
  pound: '£',
  yen: '¥',
  cent: '¢',
};

export function decodeHtmlEntities(input: string): string {
  if (!input || !HTML_ENTITY_RE.test(input)) return input;
  return input.replace(/&(#\d+|#x[\da-f]+|[a-z][a-z0-9]+);/gi, (match, entity: string) => {
    const lower = entity.toLowerCase();
    if (Object.prototype.hasOwnProperty.call(NAMED_HTML_ENTITIES, lower)) {
      return NAMED_HTML_ENTITIES[lower];
    }
    if (lower.startsWith('#x')) {
      const codePoint = Number.parseInt(lower.slice(2), 16);
      if (Number.isFinite(codePoint) && codePoint >= 0 && codePoint <= 0x10ffff) {
        try {
          return String.fromCodePoint(codePoint);
        } catch {
          return match;
        }
      }
      return match;
    }
    if (lower.startsWith('#')) {
      const codePoint = Number.parseInt(lower.slice(1), 10);
      if (Number.isFinite(codePoint) && codePoint >= 0 && codePoint <= 0x10ffff) {
        try {
          return String.fromCodePoint(codePoint);
        } catch {
          return match;
        }
      }
      return match;
    }
    return match;
  });
}

const TABLE_CELL_SEP_TOKEN = '\uE000';

function cleanRenderedText(value: string, singleLine: boolean): string {
  const normalized = value.replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ');
  if (singleLine) {
    return normalized
      .replace(new RegExp(TABLE_CELL_SEP_TOKEN, 'g'), ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }
  return normalized
    .split('\n')
    .map((line) =>
      line
        .replace(/[ \t]+/g, ' ')
        .trim()
        .replace(new RegExp(TABLE_CELL_SEP_TOKEN, 'g'), '  '),
    )
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function stripInlineAndDecode(fragment: string): string {
  const cleaned = fragment
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?[a-z][a-z0-9-]*(?:\s[^>]*)?>/gi, '');
  return cleanRenderedText(decodeHtmlEntities(cleaned), true);
}

/**
 * Converts `<ol>...</ol>` blocks into numbered lines (`1. ...`, `2. ...`)
 * and `<ul>...</ul>` blocks into bulleted lines (`• ...`) before stripping tags.
 */
function formatHtmlLists(input: string): string {
  let out = input;

  // Ordered lists: number direct/inner <li> items sequentially starting at 1.
  out = out.replace(/<ol\b[^>]*>([\s\S]*?)<\/ol\s*>/gi, (_full, inner: string) => {
    let index = 1;
    const lines: string[] = [];
    const liRegex = /<li\b[^>]*>([\s\S]*?)(?:<\/li\s*>|(?=<li\b|$))/gi;
    let match: RegExpExecArray | null = liRegex.exec(inner);
    while (match !== null) {
      const text = stripInlineAndDecode(match[1]);
      if (text) {
        lines.push(`${index}. ${text}`);
        index += 1;
      }
      match = liRegex.exec(inner);
    }
    if (lines.length === 0) {
      return `\n\n${inner}\n\n`;
    }
    return `\n\n${lines.join('\n')}\n\n`;
  });

  // Unordered lists: prefix each <li> item with `• `.
  out = out.replace(/<ul\b[^>]*>([\s\S]*?)<\/ul\s*>/gi, (_full, inner: string) => {
    const lines: string[] = [];
    const liRegex = /<li\b[^>]*>([\s\S]*?)(?:<\/li\s*>|(?=<li\b|$))/gi;
    let match: RegExpExecArray | null = liRegex.exec(inner);
    while (match !== null) {
      const text = stripInlineAndDecode(match[1]);
      if (text) {
        lines.push(`• ${text}`);
      }
      match = liRegex.exec(inner);
    }
    if (lines.length === 0) {
      return `\n\n${inner}\n\n`;
    }
    return `\n\n${lines.join('\n')}\n\n`;
  });

  // Orphaned <li> outside <ul>/<ol>
  out = out
    .replace(/<\/li\s*>\s*<li\b[^>]*>/gi, '\n• ')
    .replace(/<li\b[^>]*>/gi, '\n• ')
    .replace(/<\/li\s*>/gi, '\n');

  return out;
}

function formatTableRowInner(inner: string): string {
  const cells: string[] = [];
  const cellRegex = /<t[dh]\b[^>]*>([\s\S]*?)<\/t[dh]\s*>/gi;
  let match: RegExpExecArray | null = cellRegex.exec(inner);
  while (match !== null) {
    const cellText = stripInlineAndDecode(match[1]);
    if (cellText) {
      cells.push(cellText);
    }
    match = cellRegex.exec(inner);
  }
  return cells.join(TABLE_CELL_SEP_TOKEN);
}

function formatHtmlTables(input: string): string {
  const withWholeTables = input.replace(
    /<table\b[^>]*>([\s\S]*?)<\/table\s*>/gi,
    (_full, tableInner: string) => {
      const rows: string[] = [];
      const rowRegex = /<tr\b[^>]*>([\s\S]*?)<\/tr\s*>/gi;
      let match: RegExpExecArray | null = rowRegex.exec(tableInner);
      while (match !== null) {
        const rowText = formatTableRowInner(match[1]);
        if (rowText) {
          rows.push(rowText);
        }
        match = rowRegex.exec(tableInner);
      }
      if (rows.length === 0) {
        return `\n\n${tableInner}\n\n`;
      }
      return `\n\n${rows.join('\n')}\n\n`;
    },
  );

  // Fallback for standalone <tr> outside <table>
  return withWholeTables.replace(/<tr\b[^>]*>([\s\S]*?)<\/tr\s*>/gi, (_full, inner: string) => {
    const rowText = formatTableRowInner(inner);
    return rowText ? `${rowText}\n` : '\n';
  });
}

function stripHtmlPass(input: string): string {
  const withoutIgnored = input
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(IGNORED_PAIRED_TAG_RE, '')
    .replace(IGNORED_SINGLE_TAG_RE, '');

  const withLists = formatHtmlLists(withoutIgnored);
  const withTables = formatHtmlTables(withLists);

  const formatted = withTables
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/t[dh]\s*>/gi, '  ')
    .replace(/<\/tr\s*>/gi, '\n')
    .replace(BLOCK_TAG_RE, '\n\n')
    .replace(/<\/?[a-z][a-z0-9-]*(?:\s[^>]*)?>/gi, '');

  return decodeHtmlEntities(formatted);
}

/**
 * Safely converts RSS HTML markup and entities into readable plain text.
 * Never evaluates scripts or injects HTML elements.
 */
export function formatNewsText(value: string, options?: FormatNewsTextOptions): string {
  const singleLine = options?.singleLine ?? false;
  if (!value) return '';

  const hasTags = HTML_TAG_RE.test(value);
  const hasEntities = HTML_ENTITY_RE.test(value);
  if (!hasTags && !hasEntities) {
    return cleanRenderedText(value, singleLine);
  }

  // Entity-only plain text: decode entities while preserving literal `<` / `>` and newlines.
  if (!hasTags) {
    const decodedOnce = decodeHtmlEntities(value);
    if (HTML_TAG_RE.test(decodedOnce)) {
      // Double-encoded RSS HTML (e.g. `&lt;p&gt;Double &amp;nbsp; encoded&lt;/p&gt;`).
      const parsed = stripHtmlPass(decodedOnce);
      const finalPass = HTML_TAG_RE.test(parsed) ? stripHtmlPass(parsed) : decodeHtmlEntities(parsed);
      return cleanRenderedText(finalPass, singleLine);
    }
    return cleanRenderedText(decodedOnce, singleLine);
  }

  const firstPass = stripHtmlPass(value);
  if (HTML_TAG_RE.test(firstPass)) {
    const secondPass = stripHtmlPass(firstPass);
    return cleanRenderedText(secondPass, singleLine);
  }
  return cleanRenderedText(firstPass, singleLine);
}
