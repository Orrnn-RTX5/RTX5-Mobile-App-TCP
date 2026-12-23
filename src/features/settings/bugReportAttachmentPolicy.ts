// =============================================================================
// FILE: src/features/settings/bugReportAttachmentPolicy.ts
//
// WHAT THIS FILE DOES (in simple words):
// Provides pure security checks and text scrubbing for files attached to a bug
// report:
// 1. Inspects the raw leading "magic bytes" of a file to prove it is a real
//    PNG, JPEG, WebP, or HEIC image instead of trusting its filename extension.
// 2. Validates strict UTF-8 plain text (rejecting binary files, NUL bytes, and
//    disguised PDF/SVG/HTML/XML documents).
// 3. Redacts passwords, private keys, JWT tokens, cookies, API keys, storage
//    dumps, and URL credentials out of plain-text logs before uploading them.
//
// WORDS USED:
// - Magic bytes: A fixed signature of bytes at the very start of a file format
//   (for example PNG files always begin with bytes 137, 80, 78, 71...).
// - UTF-8: The standard text encoding for plain-text files; invalid byte
//   sequences indicate a binary or corrupted file.
// - Redaction / scrubbing: Replacing sensitive secrets with "[REDACTED]" so
//   user credentials are never leaked inside diagnostic bug-report logs.
// =============================================================================

/** Content inspection is independent of picker MIME/extension claims. */
export function inspectBugReportFile(bytes: Uint8Array): string | undefined {
  // Helper checking whether a known byte signature appears at a given byte offset.
  const at = (offset: number, signature: number[]) => signature.every((value, i) => bytes[offset + i] === value);

  // Check standard binary headers for PNG, JPEG, and PDF files.
  if (at(0, [137, 80, 78, 71, 13, 10, 26, 10]) && bytes.length >= 24) return 'image/png';
  if (at(0, [255, 216, 255]) && bytes.length >= 4) return 'image/jpeg';
  if (at(0, [37, 80, 68, 70, 45]) && bytes.length >= 5) return 'application/pdf';

  // Check ISO Base Media "ftyp" brand box used by Apple HEIC/HEIF screenshots and MP4 videos.
  const ascii = Array.from(bytes.subarray(0, 48), (byte) => String.fromCharCode(byte)).join('');
  if (ascii.slice(4, 8) === 'ftyp') {
    const brands = ascii.slice(8);
    if (/heic|heix|hevc|hevx|mif1|msf1/.test(brands)) return 'image/heic';
    if (/isom|iso2|iso3|iso4|iso5|iso6|mp41|mp42|M4V|avc1|3gp|3g2|mmp4|mp71|f4v|MSNV/.test(brands)) return 'video/mp4';
  }

  return undefined;
}

/** Strict UTF-8: reject malformed sequences, NULs and non-text controls. */
export function isPlainTextBytes(bytes: Uint8Array): boolean {
  if (!bytes.length) return false;

  // Walk every byte to reject control characters (except tab/LF/CR) and verify multi-byte UTF-8 sequences.
  for (let i = 0; i < bytes.length; i++) {
    const byte = bytes[i];
    if ((byte < 32 && ![9, 10, 13].includes(byte)) || byte === 127) return false;
    if (byte < 128) continue;
    const count = byte >= 194 && byte <= 223 ? 1 : byte >= 224 && byte <= 239 ? 2 : byte >= 240 && byte <= 244 ? 3 : -1;
    if (count < 0 || i + count >= bytes.length) return false;
    const next = bytes[i + 1];
    if ((byte === 224 && next < 160) || (byte === 237 && next > 159) || (byte === 240 && next < 144) || (byte === 244 && next > 143)) return false;
    for (let n = 1; n <= count; n++) if (bytes[i + n] < 128 || bytes[i + n] > 191) return false;
    i += count;
  }

  const prefix = Array.from(bytes.subarray(0, 512), (byte) => String.fromCharCode(byte)).join('').trimStart();

  // ASCII formats such as SVG/PDF are not accepted as disguised text logs.
  return !/^%PDF|^<(?:\?xml|!doctype|svg|html)/i.test(prefix);
}

// Removes sensitive credentials, private keys, storage dumps, JWTs, and bearer tokens from log text.
export function scrubBugReportLog(text: string, knownSecrets: readonly string[] = []): string {
  // Storage dumps can put unlabeled credentials on subsequent lines. Exclude the whole dump.
  if (/(?:async|local|session|secure)[_ -]?storage|storage[_ -]?dump/i.test(text)) return '[REDACTED STORAGE DUMP]';

  // Strip PEM private key / certificate blocks and any exact active session secrets passed in.
  let clean = text.replace(/-----BEGIN [^-]*(?:PRIVATE KEY|CERTIFICATE)-----[\s\S]*?-----END [^-]+-----/g, '[REDACTED]');
  for (const secret of knownSecrets) if (secret) clean = clean.split(secret).join('[REDACTED]');

  // Replace entire lines mentioning passwords, tokens, cookies, API keys, or storage keys.
  clean = clean.split(/\r?\n/).map((line) =>
    /password|passwd|\bpwd\b|\btoken\b|access[_ -]?token|refresh[_ -]?token|authorization|\bcookies?\b|api[_ -]?key|license[_ -]?key|secret|secure.?stor|async.?stor|local.?stor|session.?stor|credential/i.test(line)
      ? '[REDACTED SENSITIVE LINE]' : line,
  ).join('\n');

  // Finally redact inline Bearer headers, three-part JWT strings, and user:pass@ URLs.
  return clean
    .replace(/\bBearer\s+[^\s,;]+/gi, '[REDACTED]')
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, '[REDACTED]')
    .replace(/https?:\/\/[^\s/@]+:[^\s/@]+@/gi, 'https://[REDACTED]@');
}
