import { ApiError, uuidParam } from '../accounts/validation.js';

export const TASK_FIELDS = ['title', 'description', 'outcome', 'effort', 'deliverables', 'evidence'];
export const TASK_PRIORITIES = ['low', 'normal', 'high', 'urgent'];
export const TASK_STAGES = ['todo', 'in_progress', 'in_review', 'completed'];

const invalid = (msg) => new ApiError(400, 'VALIDATION_ERROR', msg);

export function cleanString(value, max = 3000) {
  if (value == null) return '';
  if (typeof value !== 'string') throw invalid('Text field must be a string.');
  if (value.includes('\0')) throw invalid('Text contains invalid characters.');
  const trimmed = value.trim();
  if (trimmed.length > max) throw invalid(`Text exceeds maximum length of ${max} characters.`);
  return trimmed;
}

export function cleanDate(value) {
  if (!value) return '';
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw invalid('Choose a valid YYYY-MM-DD date.');
  }
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed) || new Date(parsed).toISOString().slice(0, 10) !== value) {
    throw invalid('Choose a valid calendar date.');
  }
  return value;
}

export function requiresEvidenceFromText(evidenceText) {
  const norm = String(evidenceText ?? '').trim().toLowerCase();
  return !['none', 'n/a', 'not required'].includes(norm);
}

export function equalSplitOwners(ownerIds = []) {
  const uniqueIds = [...new Set((ownerIds ?? []).filter(Boolean))];
  if (uniqueIds.length === 0) return [];
  const base = Math.floor(100 / uniqueIds.length);
  let rem = 100 - base * uniqueIds.length;
  return uniqueIds.map((id) => {
    const share = base + (rem > 0 ? 1 : 0);
    if (rem > 0) rem -= 1;
    return { id, share };
  });
}

function normalizeOwners(rawOwners, fallbackUserId = null, autoSplit = false) {
  const list = Array.isArray(rawOwners) ? rawOwners : [];
  if (list.length === 0 && fallbackUserId) {
    return [{ id: uuidParam(fallbackUserId, 'Owner ID'), share: 100 }];
  }
  const parsed = list.map((o) => {
    if (typeof o === 'string') return { id: uuidParam(o, 'Owner ID'), share: null };
    return { id: uuidParam(o?.id, 'Owner ID'), share: o?.share ?? null };
  });
  if (autoSplit || parsed.some((o) => !Number.isInteger(o.share))) {
    return equalSplitOwners(parsed.map((o) => o.id));
  }
  return parsed;
}

export function studentProposalBody(input = {}, complete = false, fallbackUserId = null) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw invalid('Supply task details.');
  }
  const title = cleanString(input.title, 160);
  const description = cleanString(input.description, 3000);
  if (complete) {
    if (title.length < 3) throw invalid('Enter a task title (minimum 3 characters).');
    if (description.length < 3) throw invalid('Enter a short task description (minimum 3 characters).');
  }
  const owners = normalizeOwners(input.owners, fallbackUserId, true);
  if (owners.length > 4 || new Set(owners.map((o) => o.id)).size !== owners.length) {
    throw invalid('Select 1 to 4 unique active team members.');
  }
  if (complete && owners.length < 1) {
    throw invalid('Select at least one team member.');
  }
  return {
    title,
    description,
    outcome: cleanString(input.outcome, 3000),
    effort: cleanString(input.effort, 3000),
    deliverables: cleanString(input.deliverables, 3000),
    evidence: cleanString(input.evidence, 3000),
    priority: TASK_PRIORITIES.includes(input.priority) ? input.priority : 'normal',
    start: '',
    due: '',
    points: 0,
    owners,
    dependencies: [],
    milestoneId: null,
  };
}

export function taskBody(input = {}, complete = false) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw invalid('Supply task details.');
  }
  const data = Object.fromEntries(
    TASK_FIELDS.map((k) => [k, cleanString(input[k], k === 'title' ? 160 : 3000)]),
  );
  data.priority = input.priority ?? 'normal';
  data.start = cleanDate(input.start);
  data.due = cleanDate(input.due);
  if (!TASK_PRIORITIES.includes(data.priority)) {
    throw invalid('Select a valid task priority.');
  }
  if (data.start && data.due && data.start > data.due) {
    throw invalid('Start date cannot be after the due date.');
  }

  data.points = Number(input.points ?? 0);
  if (!Number.isSafeInteger(data.points) || data.points < 0 || data.points > 10000) {
    throw invalid('Enter whole points from 1 to 10,000 for approval.');
  }

  if (!Array.isArray(input.owners ?? []) || !Array.isArray(input.dependencies ?? [])) {
    throw invalid('Supply owner and dependency lists.');
  }

  data.owners = normalizeOwners(input.owners ?? [], null, false);
  data.dependencies = [...new Set((input.dependencies ?? []).map((d) => uuidParam(d, 'Dependency ID')))];
  data.milestoneId = null;

  if (
    data.owners.length > 4 ||
    new Set(data.owners.map((o) => o.id)).size !== data.owners.length ||
    data.owners.some((o) => !Number.isInteger(o.share) || o.share <= 0 || o.share > 100) ||
    data.dependencies.length > 100
  ) {
    throw invalid('Check the owners, percentage shares, and dependencies.');
  }

  if (complete) {
    if (data.title.length < 3) {
      throw invalid('Enter a task title (minimum 3 characters).');
    }
    if (data.description.length < 3) {
      throw invalid('Enter a short task description (minimum 3 characters).');
    }
    if (data.points < 1) {
      throw invalid('Assign whole task points (1 to 10,000) before approving.');
    }
    const totalShare = data.owners.reduce((sum, o) => sum + o.share, 0);
    if (totalShare !== 100) {
      throw invalid('Collaborative ownership shares must total exactly 100%.');
    }
  }

  return data;
}

export function subtaskInput(input = {}) {
  const title = cleanString(input?.title, 200);
  if (title.length < 1) throw invalid('Enter a subtask title.');
  return { title };
}

export function commentInput(input = {}) {
  const body = cleanString(input?.body, 2000);
  if (body.length < 1) throw invalid('Enter a comment message.');
  return { body };
}
