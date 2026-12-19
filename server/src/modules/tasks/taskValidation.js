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
  return norm !== '' && !['none', 'n/a', 'not required'].includes(norm);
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

  data.points = input.points ?? 0;
  if (!Number.isSafeInteger(data.points) || data.points < 0 || data.points > 10000) {
    throw invalid('Enter whole points from 1 to 10,000 for certification.');
  }

  if (!Array.isArray(input.owners ?? []) || !Array.isArray(input.dependencies ?? [])) {
    throw invalid('Supply owner and dependency lists.');
  }

  data.owners = (input.owners ?? []).map((o) => ({
    id: uuidParam(o?.id, 'Owner ID'),
    share: o?.share,
  }));
  data.dependencies = [...new Set((input.dependencies ?? []).map((d) => uuidParam(d, 'Dependency ID')))];
  data.milestoneId = input.milestoneId ? uuidParam(input.milestoneId, 'Milestone ID') : null;

  if (
    data.owners.length > 4 ||
    new Set(data.owners.map((o) => o.id)).size !== data.owners.length ||
    data.owners.some((o) => !Number.isInteger(o.share) || o.share <= 0 || o.share > 100) ||
    data.dependencies.length > 100
  ) {
    throw invalid('Check the owners, percentage shares, and dependencies.');
  }

  if (complete) {
    if (TASK_FIELDS.some((k) => !data[k])) {
      throw invalid('Complete every academic field before submitting or certifying.');
    }
    if (data.points < 1) {
      throw invalid('Enter whole points from 1 to 10,000.');
    }
    if (!data.due) {
      throw invalid('A due date is required.');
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
