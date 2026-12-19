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
  if (!value || typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw invalid('Choose a valid YYYY-MM-DD meeting date.');
  }
  const parsed = Date.parse(`${value}T00:00:00Z`);
  if (!Number.isFinite(parsed) || new Date(parsed).toISOString().slice(0, 10) !== value) {
    throw invalid('Choose a valid calendar date.');
  }
  return value;
}

export function cleanTime(value) {
  if (!value || typeof value !== 'string' || !/^\d{2}:\d{2}$/.test(value)) {
    throw invalid('Choose a valid HH:MM start time.');
  }
  const [hh, mm] = value.split(':').map(Number);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) {
    throw invalid('Choose a valid 24-hour start time.');
  }
  return value;
}

export function parseIstSchedule(meetingDate, startTime, durationMinutes) {
  const dateStr = cleanDate(meetingDate);
  const timeStr = cleanTime(startTime);
  const duration = Number(durationMinutes);
  if (!Number.isInteger(duration) || duration < 10 || duration > 480) {
    throw invalid('Meeting duration must be a whole number between 10 and 480 minutes.');
  }
  const startsAt = new Date(`${dateStr}T${timeStr}:00+05:30`);
  if (!Number.isFinite(startsAt.getTime())) {
    throw invalid('Invalid meeting date or start time.');
  }
  const endsAt = new Date(startsAt.getTime() + duration * 60_000);
  return {
    dateStr,
    timeStr,
    duration,
    startsAt,
    endsAt,
  };
}

export function validateVenue(mode, rawVenue) {
  if (!['online', 'offline'].includes(mode)) {
    throw invalid('Meeting mode must be online or offline.');
  }
  const venue = cleanText(rawVenue, 1000);
  if (mode === 'offline') {
    if (venue.length < 2) {
      throw invalid('Offline meetings require a physical location (minimum 2 characters).');
    }
    return venue;
  }
  if (!venue) {
    throw invalid('Online meetings require an external HTTPS meeting link.');
  }
  let parsed;
  try {
    parsed = new URL(venue);
  } catch {
    throw invalid('Enter a valid external HTTPS meeting URL.');
  }
  if (parsed.protocol !== 'https:') {
    throw invalid('Online meeting links must use the https:// protocol.');
  }
  if (parsed.username || parsed.password) {
    throw invalid('Meeting link must not include embedded credentials.');
  }
  return parsed.toString();
}

export function meetingScheduleBody(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw invalid('Supply meeting details.');
  }
  const title = cleanText(input.title, 160);
  if (title.length < 3) {
    throw invalid('Meeting title must be at least 3 characters.');
  }
  const agenda = cleanText(input.agenda, 3000);
  if (agenda.length < 3) {
    throw invalid('Meeting agenda or purpose must be at least 3 characters.');
  }
  const instructions = cleanText(input.instructions, 2000);
  const mode = input.mode;
  const venue = validateVenue(mode, input.venue);
  const { dateStr, timeStr, duration, startsAt, endsAt } = parseIstSchedule(
    input.meetingDate,
    input.startTime,
    input.durationMinutes,
  );
  const projectId = input.projectId ? uuidParam(input.projectId, 'Project ID') : null;
  const milestoneId = input.milestoneId ? uuidParam(input.milestoneId, 'Milestone ID') : null;
  const rawParticipants = Array.isArray(input.participantIds) ? input.participantIds : [];
  const participantIds = [...new Set(rawParticipants.map((id) => uuidParam(id, 'Participant Student ID')))];

  return {
    title,
    agenda,
    instructions,
    mode,
    venue,
    meetingDate: dateStr,
    startTime: timeStr,
    durationMinutes: duration,
    startsAt,
    endsAt,
    projectId,
    milestoneId,
    participantIds,
  };
}

export function studentMeetingRequestBody(input = {}) {
  const scope = input.scope === 'individual' ? 'individual' : input.scope === 'team' ? 'team' : null;
  if (!scope) {
    throw invalid('Choose individual or team meeting scope.');
  }
  const title = cleanText(input.title, 160);
  if (title.length < 3) {
    throw invalid('Meeting title must be at least 3 characters.');
  }
  const agenda = cleanText(input.agenda, 3000);
  if (agenda.length < 3) {
    throw invalid('Meeting purpose or agenda must be at least 3 characters.');
  }
  const mode = input.mode;
  if (!['online', 'offline'].includes(mode)) {
    throw invalid('Choose online or offline meeting mode.');
  }
  const rawVenue = cleanText(input.venue, 1000);
  let venue = rawVenue;
  if (rawVenue) {
    venue = validateVenue(mode, rawVenue);
  }
  const instructions = cleanText(input.instructions, 2000);
  const { dateStr, timeStr, duration } = parseIstSchedule(
    input.meetingDate,
    input.startTime,
    input.durationMinutes,
  );
  const projectId = input.projectId ? uuidParam(input.projectId, 'Project ID') : null;
  const milestoneId = input.milestoneId ? uuidParam(input.milestoneId, 'Milestone ID') : null;

  return {
    scope,
    title,
    agenda,
    instructions,
    mode,
    venue,
    meetingDate: dateStr,
    startTime: timeStr,
    durationMinutes: duration,
    projectId,
    milestoneId,
  };
}

export function attendanceStatusValue(status) {
  if (!['present', 'absent'].includes(status)) {
    throw invalid('Attendance status must be present or absent.');
  }
  return status;
}

export function attendanceEntriesInput(entries) {
  if (!Array.isArray(entries) || entries.length === 0) {
    throw invalid('Provide attendance entries for meeting participants.');
  }
  const seen = new Set();
  return entries.map((entry) => {
    const studentId = uuidParam(entry?.studentId, 'Student ID');
    if (seen.has(studentId)) {
      throw invalid('Duplicate student in attendance submission.');
    }
    seen.add(studentId);
    const status = attendanceStatusValue(entry?.status);
    const remarks = cleanText(entry?.remarks, 500);
    return { studentId, status, remarks };
  });
}

export function journalBodyInput(input = {}) {
  const discussionSummary = cleanText(input.discussionSummary, 4000);
  const mentorFeedback = cleanText(input.mentorFeedback, 4000);
  const decisionsMade = cleanText(input.decisionsMade, 4000);
  const nextMeetingSuggestion = cleanText(input.nextMeetingSuggestion, 1000);
  const changeReason = cleanText(input.changeReason, 500);
  if (!discussionSummary && !mentorFeedback && !decisionsMade && !nextMeetingSuggestion) {
    throw invalid('Enter at least one journal section before saving.');
  }
  return {
    discussionSummary,
    mentorFeedback,
    decisionsMade,
    nextMeetingSuggestion,
    changeReason,
  };
}

export function actionItemInput(input = {}) {
  const title = cleanText(input.title, 160);
  if (title.length < 3) {
    throw invalid('Action item title must be at least 3 characters.');
  }
  const description = cleanText(input.description, 2000);
  const rawAssignees = Array.isArray(input.assigneeIds) ? input.assigneeIds : [];
  const assigneeIds = [...new Set(rawAssignees.map((id) => uuidParam(id, 'Assignee Student ID')))];
  const dueOn = input.dueOn ? cleanDate(input.dueOn) : null;
  const milestoneId = input.milestoneId ? uuidParam(input.milestoneId, 'Milestone ID') : null;
  return { title, description, assigneeIds, dueOn, milestoneId };
}
