import { ApiError, uuidParam } from '../accounts/validation.js';
import { EVIDENCE_FORMATS, evidenceFilePolicy } from '../evidence/evidenceFilePolicy.js';

const invalid = (msg) => new ApiError(400, 'VALIDATION_ERROR', msg);

export const DEFAULT_CUSTOM_FORMATS = ['pdf', 'docx', 'pptx', 'xlsx', 'png', 'jpg', 'jpeg', 'txt'];

export function finalSubmissionFilePolicy(env = process.env) {
  const maxBytes = Number(env.FINAL_SUBMISSION_MAX_BYTES ?? 10 * 1024 * 1024);
  const base = evidenceFilePolicy({
    ...env,
    EVIDENCE_MAX_BYTES: String(Math.min(10 * 1024 * 1024, Math.max(1024, maxBytes))),
  });
  return {
    ...base,
    maxAggregateBytes: 50 * 1024 * 1024,
    maxFiles: 15,
  };
}

export function cleanText(value, max = 4000) {
  if (value == null) return '';
  if (typeof value !== 'string') throw invalid('Text field must be a string.');
  if (value.includes('\0')) throw invalid('Text contains invalid characters.');
  const trimmed = value.trim();
  if (trimmed.length > max) throw invalid(`Text exceeds maximum length of ${max} characters.`);
  return trimmed;
}

export function validateHttpsUrl(value, label, required = false) {
  const clean = cleanText(value, 1000);
  if (!clean) {
    if (required) throw invalid(`${label} is required.`);
    return '';
  }
  let parsed;
  try {
    parsed = new URL(clean);
  } catch {
    throw invalid(`${label} must be a valid https:// URL.`);
  }
  if (parsed.protocol !== 'https:') {
    throw invalid(`${label} must use the https:// protocol.`);
  }
  if (parsed.username || parsed.password) {
    throw invalid(`${label} must not include embedded credentials.`);
  }
  return parsed.toString();
}

export function draftInput(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw invalid('Supply final submission draft details.');
  }
  const revision = Number(input.revision);
  if (!Number.isInteger(revision) || revision < 1) {
    throw invalid('Supply a valid draft revision.');
  }
  return {
    revision,
    summary: cleanText(input.summary, 4000),
    repositoryUrl: validateHttpsUrl(input.repositoryUrl, 'Source Code Repository Link', false),
    demoUrl: validateHttpsUrl(input.demoUrl, 'Project Demonstration Link', false),
    videoUrl: validateHttpsUrl(input.videoUrl, 'Demonstration Video Link', false),
  };
}

export function requirementInput(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw invalid('Supply requirement details.');
  }
  const name = cleanText(input.name, 160);
  if (name.length < 2) {
    throw invalid('Requirement name must be at least 2 characters.');
  }
  const instructions = cleanText(input.instructions, 500);
  const isRequired = input.isRequired !== undefined ? Boolean(input.isRequired) : true;
  let acceptedFormats = DEFAULT_CUSTOM_FORMATS;
  if (Array.isArray(input.acceptedFormats) && input.acceptedFormats.length > 0) {
    const cleaned = [...new Set(input.acceptedFormats.map((x) => String(x).trim().toLowerCase()).filter(Boolean))];
    if (cleaned.some((f) => !EVIDENCE_FORMATS[f])) {
      throw invalid('Requirement contains an unsupported file format.');
    }
    acceptedFormats = cleaned;
  }
  return { name, instructions, isRequired, acceptedFormats };
}

export function reviewInput(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw invalid('Supply review details.');
  }
  const versionId = uuidParam(input.versionId, 'Submission Version ID');
  const decision = input.decision;
  if (!['approved', 'corrections'].includes(decision)) {
    throw invalid('Choose a valid review decision (approved or corrections).');
  }
  const feedback = cleanText(input.feedback, 2000);
  if (decision === 'corrections' && feedback.length < 3) {
    throw invalid('Correction feedback is required (minimum 3 characters).');
  }
  return { versionId, decision, feedback };
}
