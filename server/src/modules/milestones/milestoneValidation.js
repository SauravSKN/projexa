import { ApiError, uuidParam } from '../accounts/validation.js';

const invalid = (msg) => new ApiError(400, 'VALIDATION_ERROR', msg);

export function cleanText(value, max = 3000) {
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

export function milestoneBody(input = {}, complete = false) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw invalid('Supply milestone details.');
  }
  const title = cleanText(input.title, 160);
  const description = cleanText(input.description, 3000);
  const outcomes = cleanText(input.outcomes, 3000);
  const startsOn = cleanDate(input.startsOn);
  const dueOn = cleanDate(input.dueOn);
  const position = input.position ?? 1;

  if (!Number.isInteger(position) || position < 1 || position > 1000) {
    throw invalid('Roadmap position must be a whole number between 1 and 1000.');
  }
  if (startsOn && dueOn && startsOn > dueOn) {
    throw invalid('Target deadline must be on or after the start date.');
  }

  if (!Array.isArray(input.taskIds ?? []) || !Array.isArray(input.dependencyIds ?? [])) {
    throw invalid('Task and dependency lists must be arrays.');
  }
  const taskIds = [...new Set((input.taskIds ?? []).map((id) => uuidParam(id, 'Task ID')))];
  const dependencyIds = [...new Set((input.dependencyIds ?? []).map((id) => uuidParam(id, 'Prerequisite Milestone ID')))];

  if (taskIds.length > 100 || dependencyIds.length > 25) {
    throw invalid('Exceeded maximum linked tasks or dependencies.');
  }

  if (complete) {
    if (title.length < 2) {
      throw invalid('Enter a milestone title (minimum 2 characters).');
    }
    if (!dueOn) {
      throw invalid('A target deadline is required.');
    }
  }

  return {
    title,
    description,
    outcomes,
    startsOn,
    dueOn,
    position,
    taskIds,
    dependencyIds,
  };
}

export function completionSubmissionInput(input = {}) {
  const summary = cleanText(input.summary, 3000);
  if (summary.length < 3) {
    throw invalid('Provide a milestone completion summary (minimum 3 characters).');
  }
  const outcomesAchieved = cleanText(input.outcomesAchieved, 3000);
  const limitations = cleanText(input.limitations, 3000);
  const rawEvIds = Array.isArray(input.evidenceVersionIds) ? input.evidenceVersionIds : [];
  const evidenceVersionIds = [...new Set(rawEvIds.map((id) => uuidParam(id, 'Evidence Version ID')))];
  if (evidenceVersionIds.length > 50) {
    throw invalid('Select at most 50 evidence versions.');
  }
  return { summary, outcomesAchieved, limitations, evidenceVersionIds };
}

export function extensionRequestInput(input = {}) {
  const requestedDueOn = cleanDate(input.requestedDueOn);
  if (!requestedDueOn) {
    throw invalid('Specify the requested new deadline.');
  }
  const reason = cleanText(input.reason, 1000);
  if (reason.length < 3) {
    throw invalid('Provide a reason for the deadline extension (minimum 3 characters).');
  }
  return { requestedDueOn, reason };
}

export function computeMilestoneProgress(tasks) {
  let totalPoints = 0;
  let certifiedPoints = 0;
  let certifiedTaskCount = 0;
  for (const t of tasks) {
    if (t.state === 'cancelled') continue;
    const pts = Number(t.points) || 0;
    totalPoints += pts;
    if (t.state === 'completed' && t.completionCertification) {
      certifiedPoints += pts;
      certifiedTaskCount += 1;
    }
  }
  const progressPercent = totalPoints > 0 ? Math.round((certifiedPoints * 100) / totalPoints) : null;
  return {
    totalPoints,
    certifiedPoints,
    taskCount: tasks.filter((t) => t.state !== 'cancelled').length,
    certifiedTaskCount,
    progressPercent,
  };
}
