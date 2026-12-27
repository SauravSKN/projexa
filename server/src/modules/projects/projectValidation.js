import { ApiError } from '../accounts/validation.js';

const invalid = (message) => new ApiError(400, 'VALIDATION_ERROR', message);

export const PROPOSAL_FIELDS = {
  title: ['Project title', 8, 160],
  domain: ['Project domain', 2, 100],
  abstract: ['Abstract', 15, 4000],
  problem: ['Problem statement', 15, 4000],
  solution: ['Proposed solution & objectives', 10, 4000],
  scope: ['Project scope & expected outcomes', 10, 4000],
  technology: ['Technology stack', 0, 1500],
};

const OPTIONAL_LEGACY_FIELDS = {
  objectives: ['Objectives', 0, 4000],
  outcomes: ['Expected outcomes', 0, 4000],
};

function cleanText(input, label, max) {
  if (input == null) return '';
  if (typeof input !== 'string') throw invalid(`${label} must be text.`);
  const trimmed = input.trim();
  if (trimmed.includes('\0') || /[<>]/.test(trimmed)) {
    throw invalid(`${label} contains unsupported characters.`);
  }
  if (trimmed.length > max) {
    throw invalid(`${label} must be at most ${max} characters.`);
  }
  return trimmed;
}

export function normalizeProposal(input = {}, complete = false) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw invalid('Supply proposal fields.');
  }
  const normalizedInput = {
    ...input,
    solution: input.solution ?? input.solutionAndObjectives,
    scope: input.scope ?? input.scopeAndOutcomes,
  };
  const values = {};
  for (const [key, [label, min, max]] of Object.entries(PROPOSAL_FIELDS)) {
    const value = cleanText(normalizedInput[key], label, max);
    if (complete && min > 0 && value.length < min) {
      throw invalid(`${label} requires at least ${min} characters.`);
    }
    values[key] = value;
  }
  for (const [key, [label, , max]] of Object.entries(OPTIONAL_LEGACY_FIELDS)) {
    if (normalizedInput[key] !== undefined && normalizedInput[key] !== null) {
      const value = cleanText(normalizedInput[key], label, max);
      if (value) values[key] = value;
    }
  }
  return values;
}

export function revisionOf(value) {
  const num = Number(value);
  if (!Number.isSafeInteger(num) || num < 1) {
    throw invalid('Supply the current draft revision number.');
  }
  return num;
}

export function reviewDecisionInput(body = {}) {
  const decision = body?.decision;
  if (!['approved', 'corrections', 'rejected'].includes(decision)) {
    throw invalid('Choose approved, corrections, or rejected.');
  }
  const feedback = cleanText(body?.feedback, 'Review feedback', 3000);
  if (decision !== 'approved' && feedback.length < 3) {
    throw invalid('Enter review feedback of at least 3 characters when requesting corrections or rejecting.');
  }
  return { decision, feedback: feedback || null };
}

const STOP_WORDS = new Set([
  'a', 'an', 'and', 'as', 'at', 'by', 'for', 'in', 'of', 'on', 'or', 'the', 'to', 'using', 'with',
]);

export function normalizeTitleText(value) {
  return String(value ?? '')
    .normalize('NFKD')
    .replace(/\p{Mark}/gu, '')
    .toLowerCase()
    .replace(/[^\p{Letter}\p{Number}]+/gu, ' ')
    .trim();
}

function titleTokens(value) {
  return new Set(
    normalizeTitleText(value)
      .split(/\s+/)
      .filter((word) => word.length > 1 && !STOP_WORDS.has(word)),
  );
}

export function computeSimilarTitles(title, candidates) {
  const phrase = normalizeTitleText(title);
  if (!phrase) return [];
  const left = titleTokens(title);
  return candidates
    .flatMap((item) => {
      const candidatePhrase = normalizeTitleText(item.title);
      if (!candidatePhrase) return [];
      const exact = phrase === candidatePhrase;
      const right = titleTokens(item.title);
      const common = [...left].filter((word) => right.has(word)).length;
      const score = common / Math.max(1, left.size + right.size - common);
      if (exact || (common >= 2 && score >= 0.5)) {
        return [
          {
            projectId: item.projectId ?? null,
            projectCode: item.projectCode ?? null,
            title: item.title,
            match: exact ? 'exact' : 'similar',
            score: exact ? 1 : Number(score.toFixed(2)),
          },
        ];
      }
      return [];
    })
    .sort((a, b) => b.score - a.score || a.title.localeCompare(b.title))
    .slice(0, 8);
}

export const DOCUMENT_MAX_BYTES = 10 * 1024 * 1024;
export const DOCUMENT_MAX_ATTACHMENTS = 5;

const SIGNATURES = {
  'application/pdf': { bytes: Buffer.from('%PDF-'), ext: 'pdf' },
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': {
    bytes: Buffer.from([0x50, 0x4b, 0x03, 0x04]),
    ext: 'docx',
  },
  'image/png': { bytes: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), ext: 'png' },
  'image/jpeg': { bytes: Buffer.from([0xff, 0xd8, 0xff]), ext: 'jpg' },
};

export function normalizeSafeFilename(name) {
  if (typeof name !== 'string') throw invalid('Supply a valid filename.');
  const base = name
    .replace(/[/\\]/g, '')
    .split('')
    .filter((ch) => ch.charCodeAt(0) >= 32 && ch.charCodeAt(0) !== 127)
    .join('')
    .trim();
  if (!base || base.length > 160) {
    throw invalid('Filename must be between 1 and 160 characters.');
  }
  return base;
}

export function validateDocumentUpload(buffer, rawName, contentType) {
  const filename = normalizeSafeFilename(rawName);
  const spec = SIGNATURES[contentType];
  if (!spec) {
    throw invalid('Upload a PDF, DOCX, PNG, or JPEG document.');
  }
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw invalid('Uploaded file cannot be empty.');
  }
  if (buffer.length > DOCUMENT_MAX_BYTES) {
    throw new ApiError(413, 'FILE_TOO_LARGE', 'Project attachments must be 10 MB or smaller.');
  }
  if (!buffer.subarray(0, spec.bytes.length).equals(spec.bytes)) {
    throw invalid(`File contents do not match a valid ${spec.ext.toUpperCase()} document.`);
  }
  return { filename, contentType, ext: spec.ext, bytes: buffer.length, buffer };
}
