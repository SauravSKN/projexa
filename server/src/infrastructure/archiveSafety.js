import { ApiError } from '../modules/accounts/validation.js';

const OFFICE_FORBIDDEN = /(^\/|\\|(^|\/)\.\.(\/|$)|vbaProject|activeX|embeddings\/|externalLinks\/|\.bin$)/i;
const ZIP_EXECUTABLE_FORBIDDEN = /\.(exe|dll|bat|cmd|ps1|vbs|vbe|js|jse|wsf|wsh|msi|msp|scr|com|pif|hta|jar|sh)$/i;
// eslint-disable-next-line no-control-regex
const UNSAFE_FILENAME = /[\x00-\x1f\x7f/\\:\u202a-\u202e\u2066-\u2069]/u;

const invalid = (msg) => new ApiError(400, 'VALIDATION_ERROR', msg);

/**
 * Decode, normalize, and validate an uploaded filename without allowing path traversal or bidi spoofing.
 */
export function normalizeSafeFilename(rawName, { maxLength = 160, requireExtension = false } = {}) {
  let filename;
  try {
    filename = decodeURIComponent(rawName ?? '').trim().normalize('NFC');
  } catch {
    throw invalid('Choose a valid filename.');
  }
  if (
    !filename ||
    filename.length > maxLength ||
    filename.includes('..') ||
    UNSAFE_FILENAME.test(filename) ||
    (requireExtension && !filename.includes('.'))
  ) {
    throw invalid('Choose a safe filename without path or control characters.');
  }
  return filename;
}

/**
 * Inspect ZIP / OOXML containers via central directory metadata without extracting untrusted archive entries.
 */
export function inspectArchiveSafety(
  bytes,
  { requiredRoots = [], forbidExecutables = false, maxEntries = 1500, maxExpandedBytes = 64 * 1024 * 1024 } = {},
) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 22 || bytes.readUInt32LE(0) !== 0x04034b50) return false;
  const end = bytes.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0 || end + 22 > bytes.length || bytes.readUInt16LE(end + 4) || bytes.readUInt16LE(end + 6)) return false;

  const count = bytes.readUInt16LE(end + 10);
  const centralSize = bytes.readUInt32LE(end + 12);
  let offset = bytes.readUInt32LE(end + 16);
  let totalExpanded = 0;
  const names = new Set();

  if (count > maxEntries || offset + centralSize !== end) return false;

  for (let n = 0; n < count; n++) {
    if (offset + 46 > end || bytes.readUInt32LE(offset) !== 0x02014b50) return false;
    const flags = bytes.readUInt16LE(offset + 8);
    const uncompressedSize = bytes.readUInt32LE(offset + 24);
    const nameLen = bytes.readUInt16LE(offset + 28);
    const extraLen = bytes.readUInt16LE(offset + 30);
    const commentLen = bytes.readUInt16LE(offset + 32);
    const next = offset + 46 + nameLen + extraLen + commentLen;
    if (next > end || (flags & 1)) return false;

    totalExpanded += uncompressedSize;
    const name = bytes.toString('utf8', offset + 46, offset + 46 + nameLen);
    if (
      totalExpanded > maxExpandedBytes ||
      names.has(name) ||
      OFFICE_FORBIDDEN.test(name) ||
      (forbidExecutables && ZIP_EXECUTABLE_FORBIDDEN.test(name))
    ) {
      return false;
    }
    names.add(name);
    offset = next;
  }

  if (offset !== end) return false;
  return requiredRoots.every((root) => names.has(root));
}
