export class ApiError extends Error {
  constructor(status, code, message, details = null) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const invalid = (message) => new ApiError(400, 'VALIDATION_ERROR', message);

export const ROLES = ['student', 'mentor', 'admin'];
export const STATUSES = ['active', 'disabled'];

export function field(value, label, min, max) {
  const cleaned = typeof value === 'string' ? value.trim() : '';
  if (cleaned.length < min || cleaned.length > max) throw invalid(`${label} is invalid.`);
  return cleaned;
}

export function optionalText(value, label, max = 200) {
  if (value === undefined || value === null || String(value).trim() === '') return '';
  return field(String(value), label, 1, max);
}

export function uuidParam(value, label = 'Identifier') {
  const cleaned = typeof value === 'string' ? value.trim() : '';
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cleaned)) {
    throw invalid(`${label} is invalid.`);
  }
  return cleaned.toLowerCase();
}

export function emailAddress(value) {
  const email = field(value, 'Email address', 3, 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw invalid('Enter a valid email address.');
  return email;
}

export function passwordValue(value, isNew = false) {
  if (typeof value !== 'string' || !value || Buffer.byteLength(value, 'utf8') > 72) {
    throw invalid('Enter a password of at most 72 UTF-8 bytes.');
  }
  if (isNew && [...value].length < 12) throw invalid('Use at least 12 characters.');
  return value;
}

export function accountInput(body) {
  const role = body?.role;
  if (role !== 'student' && role !== 'mentor') {
    throw new ApiError(
      role === 'admin' ? 403 : 400,
      role === 'admin' ? 'FORBIDDEN' : 'VALIDATION_ERROR',
      'Choose Student or Mentor.',
    );
  }
  const department =
    role === 'student'
      ? field(body.department, 'Department', 2, 100)
      : optionalText(body.department, 'Department', 100) || null;

  const rollRaw = role === 'student' ? optionalText(body.rollNumber, 'Roll number', 40) : '';
  const semRaw = role === 'student' ? optionalText(body.semester, 'Semester', 24) : '';
  const batchRaw = role === 'student' ? optionalText(body.batch, 'Batch', 32) : '';
  const divRaw = role === 'student' ? optionalText(body.division, 'Division', 8) : '';
  if (divRaw && !/^[A-Za-z0-9]{1,3}$/.test(divRaw)) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Division must be 1 to 3 letters or digits (e.g. A, B, C).');
  }

  return {
    role,
    email: emailAddress(body.email),
    fullName: field(body.fullName, 'Full name', 2, 100),
    enrollment: role === 'student' ? field(body.enrollment, 'Enrollment number', 2, 40).toUpperCase() : null,
    rollNumber: rollRaw ? rollRaw.toUpperCase() : null,
    department,
    semester: semRaw || null,
    batch: batchRaw ? batchRaw.toUpperCase() : null,
    division: divRaw ? divRaw.toUpperCase() : null,
    academicSessionId:
      role === 'student' && body.academicSessionId ? uuidParam(body.academicSessionId, 'Academic session') : null,
  };
}

export function studentAcademicsInput(body) {
  const rollRaw = optionalText(body?.rollNumber, 'Roll number', 40);
  const semRaw = optionalText(body?.semester, 'Semester', 24);
  const batchRaw = optionalText(body?.batch, 'Batch', 32);
  const divRaw = optionalText(body?.division, 'Division', 8);
  if (divRaw && !/^[A-Za-z0-9]{1,3}$/.test(divRaw)) {
    throw new ApiError(400, 'VALIDATION_ERROR', 'Division must be 1 to 3 letters or digits (e.g. A, B, C).');
  }
  return {
    enrollment: field(body?.enrollment, 'Enrollment number', 2, 40).toUpperCase(),
    rollNumber: rollRaw ? rollRaw.toUpperCase() : null,
    department: field(body?.department, 'Department', 2, 100),
    semester: semRaw || null,
    batch: batchRaw ? batchRaw.toUpperCase() : null,
    division: divRaw ? divRaw.toUpperCase() : null,
    academicSessionId: body?.academicSessionId ? uuidParam(body.academicSessionId, 'Academic session') : null,
  };
}
