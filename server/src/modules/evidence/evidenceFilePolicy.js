import { createHash } from 'node:crypto';
import { ApiError } from '../accounts/validation.js';
import { inspectArchiveSafety, normalizeSafeFilename } from '../../infrastructure/archiveSafety.js';

const invalid = (msg) => new ApiError(400, 'VALIDATION_ERROR', msg);

const OFFICE = 'application/vnd.openxmlformats-officedocument.';

export const EVIDENCE_FORMATS = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  docx: `${OFFICE}wordprocessingml.document`,
  xlsx: `${OFFICE}spreadsheetml.sheet`,
  pptx: `${OFFICE}presentationml.presentation`,
  txt: 'text/plain',
  py: 'text/plain',
  ts: 'text/plain',
  js: 'text/plain',
  sql: 'text/plain',
};

const OFFICE_ROOTS = {
  docx: 'word/document.xml',
  xlsx: 'xl/workbook.xml',
  pptx: 'ppt/presentation.xml',
};

export function evidenceFilePolicy(env = process.env) {
  const bytes = Number(env.EVIDENCE_MAX_BYTES ?? 5 * 1024 * 1024);
  if (!Number.isSafeInteger(bytes) || bytes < 1024 || bytes > 10 * 1024 * 1024) {
    throw new Error('EVIDENCE_MAX_BYTES must be between 1024 and 10485760.');
  }
  const extensions = (env.EVIDENCE_EXTENSIONS ?? Object.keys(EVIDENCE_FORMATS).join(','))
    .split(',')
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean);
  if (extensions.some((x) => !Object.hasOwn(EVIDENCE_FORMATS, x))) {
    throw new Error('EVIDENCE_EXTENSIONS contains an unsupported format.');
  }
  return {
    bytes,
    maxAggregateBytes: 25 * 1024 * 1024,
    maxFiles: 12,
    extensions: [...new Set(extensions)],
  };
}

export function validateEvidenceFile(buffer, encodedName, policy) {
  const filename = normalizeSafeFilename(encodedName, { maxLength: 160, requireExtension: true });
  const ext = filename.split('.').at(-1).toLowerCase();
  if (!policy.extensions.includes(ext) || !Buffer.isBuffer(buffer) || !buffer.length || buffer.length > policy.bytes) {
    throw invalid('Check the allowed file extensions and size limit (up to 5 MB per file).');
  }
  const type = EVIDENCE_FORMATS[ext];
  const starts = (signature) => buffer.subarray(0, signature.length).equals(signature);
  const valid =
    ext === 'pdf'
      ? starts(Buffer.from('%PDF-'))
      : ext === 'png'
        ? starts(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
        : ['jpg', 'jpeg'].includes(ext)
          ? starts(Buffer.from([255, 216, 255]))
          : OFFICE_ROOTS[ext]
            ? inspectArchiveSafety(buffer, { requiredRoots: ['[Content_Types].xml', OFFICE_ROOTS[ext]] })
            : !buffer.includes(0) && !buffer.toString('utf8').includes('\uFFFD');

  if (!valid) {
    throw invalid('The uploaded file content does not match its extension or permitted format.');
  }

  return {
    filename,
    type,
    ext,
    checksum: createHash('sha256').update(buffer).digest('hex'),
    buffer,
  };
}
