import { ApiError, uuidParam } from '../accounts/validation.js';

export const EVIDENCE_CATEGORIES = [
  'Source Code',
  'UI / UX Design',
  'Documentation',
  'Testing',
  'Research',
  'Database',
  'Deployment',
  'Other',
];

export const EVIDENCE_KINDS = ['individual', 'collaborative'];
export const EVIDENCE_STATES = ['draft', 'submitted', 'corrections', 'verified', 'rejected'];
export const EDITABLE_EVIDENCE_STATES = ['draft', 'corrections', 'rejected'];

const invalid = (msg) => new ApiError(400, 'VALIDATION_ERROR', msg);

export function cleanText(value, max = 4000) {
  if (value == null) return '';
  if (typeof value !== 'string') throw invalid('Text field must be a string.');
  if (value.includes('\0')) throw invalid('Text contains invalid characters.');
  const trimmed = value.trim();
  if (trimmed.length > max) throw invalid(`Text exceeds maximum length of ${max} characters.`);
  return trimmed;
}

export function validateExternalLinks(links) {
  if (!Array.isArray(links ?? [])) {
    throw invalid('External links must be a list.');
  }
  if (links.length > 12) {
    throw invalid('Use at most 12 external supporting links.');
  }
  const normalized = [];
  for (const item of links) {
    const raw = cleanText(item, 500);
    if (!raw) continue;
    let url;
    try {
      url = new URL(raw);
    } catch {
      throw invalid('Enter valid HTTPS external links.');
    }
    if (url.protocol !== 'https:' || url.username || url.password) {
      throw invalid('Only HTTPS links without embedded credentials are permitted.');
    }
    normalized.push(url.href);
  }
  return [...new Set(normalized)];
}

export function parseEvidenceBody(input = {}, { actorId, complete = false } = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw invalid('Supply valid evidence details.');
  }
  const title = cleanText(input.title, 160);
  const description = cleanText(input.description, 8000);
  const category = input.category ?? 'Other';
  const kind = input.kind ?? 'individual';

  if (!EVIDENCE_CATEGORIES.includes(category)) {
    throw invalid('Select a valid evidence category.');
  }
  if (!EVIDENCE_KINDS.includes(kind)) {
    throw invalid('Select individual or collaborative evidence.');
  }

  const rawContributors = Array.isArray(input.contributors) ? input.contributors : [];
  if (rawContributors.length > 4) {
    throw invalid('Select at most 4 contributors.');
  }
  const contributorIds = [...new Set(rawContributors.map((id) => uuidParam(id, 'Contributor ID')))];

  const finalContributors =
    kind === 'individual'
      ? [actorId]
      : contributorIds.length > 0
        ? contributorIds
        : [actorId];

  if (kind === 'individual' && contributorIds.some((id) => id !== actorId)) {
    throw invalid('Individual evidence can only be attributed to yourself.');
  }

  const links = validateExternalLinks(input.links ?? []);

  if (complete && !title) {
    throw invalid('Enter a deliverable title before submitting.');
  }

  return {
    title,
    description,
    category,
    kind,
    contributors: finalContributors,
    links,
  };
}
