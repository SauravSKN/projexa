import { requireAdmin } from './authorization.js';
import { accountInput, ApiError } from './validation.js';

const BASE_HEADINGS = ['fullName', 'email', 'enrollment', 'department', 'batch', 'sessionCode'];
const EXTENDED_HEADINGS = ['fullName', 'email', 'enrollment', 'rollNumber', 'department', 'batch', 'sessionCode'];
const MENTOR_HEADINGS = ['fullName', 'email', 'department'];

const invalid = (message) => new ApiError(400, 'VALIDATION_ERROR', message);

export function parseCsv(source, customAllowedHeaders = null) {
  if (typeof source !== 'string' || !source.trim() || source.length > 12000) {
    throw invalid('Upload a CSV up to 12,000 characters.');
  }
  const csv = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const records = [];
  let value = '';
  let record = [];
  let quoted = false;
  let finishedQuote = false;
  let line = 1;
  let firstLine = 1;

  for (let index = 0; index <= csv.length; index++) {
    const ch = csv[index] ?? '\n';
    if (quoted) {
      if (ch === '"' && csv[index + 1] === '"') {
        index++;
        value += '"';
      } else if (ch === '"') {
        quoted = false;
        finishedQuote = true;
      } else {
        value += ch;
        if (ch === '\n') line++;
      }
      continue;
    }
    if (ch === ',' || ch === '\n') {
      record.push(value);
      value = '';
      finishedQuote = false;
      if (ch === '\n') {
        if (record.some((entry) => entry.trim())) records.push({ line: firstLine, record });
        record = [];
        firstLine = ++line;
      }
    } else if (ch === '"' && !value && !finishedQuote) {
      quoted = true;
    } else if (ch === '"' || finishedQuote) {
      throw invalid(`Unexpected quote or text on CSV line ${line}.`);
    } else {
      value += ch;
    }
  }
  if (quoted) throw invalid('An unclosed quoted field was found.');

  const header = records.shift()?.record.map((item) => item.trim());
  if (customAllowedHeaders) {
    const okCustom =
      header?.length === customAllowedHeaders.length &&
      customAllowedHeaders.every((key, index) => key === header[index]);
    if (!okCustom) {
      throw invalid(`Use the supplied template and keep its column headers in order: ${customAllowedHeaders.join(', ')}`);
    }
    if (!records.length || records.length > 40) {
      throw invalid('Include 1–40 rows per import.');
    }
    return { headings: customAllowedHeaders, records };
  }
  const isBase =
    header?.length === BASE_HEADINGS.length && BASE_HEADINGS.every((key, index) => key === header[index]);
  const isExtended =
    header?.length === EXTENDED_HEADINGS.length && EXTENDED_HEADINGS.every((key, index) => key === header[index]);

  if (!isBase && !isExtended) {
    throw invalid(`Use the supplied template and keep its column headers in order: ${EXTENDED_HEADINGS.join(', ')}`);
  }
  if (!records.length || records.length > 40) {
    throw invalid('Include 1–40 student rows per import.');
  }
  return { headings: isExtended ? EXTENDED_HEADINGS : BASE_HEADINGS, records };
}

export function createImportService(pool, accountService) {
  async function validateRows(actor, payload) {
    requireAdmin(actor);
    const source = typeof payload === 'string' ? payload : payload?.csv;
    const { headings, records } = parseCsv(source);

    const items = records.map(({ line, record }) => {
      const data = Object.fromEntries(headings.map((key, index) => [key, record[index]?.trim() ?? '']));
      return {
        line,
        data,
        account: null,
        errors:
          record.length === headings.length && !record.some((val) => /[\r\n]/.test(val))
            ? []
            : ['Use one field per column and keep each value on one line.'],
      };
    });

    const countValues = (key) =>
      items.reduce((map, { data }) => {
        const val = (data[key] ?? '').toLowerCase();
        return val ? map.set(val, (map.get(val) ?? 0) + 1) : map;
      }, new Map());

    const emails = countValues('email');
    const enrollments = countValues('enrollment');
    const rollNumbers = countValues('rollNumber');

    for (const item of items) {
      const { data, errors } = item;
      if (data.email && (emails.get(data.email.toLowerCase()) ?? 0) > 1) {
        errors.push('Email appears more than once in this file.');
      }
      if (data.enrollment && (enrollments.get(data.enrollment.toLowerCase()) ?? 0) > 1) {
        errors.push('Enrollment appears more than once in this file.');
      }
      if (data.rollNumber && (rollNumbers.get(data.rollNumber.toLowerCase()) ?? 0) > 1) {
        errors.push('Roll number appears more than once in this file.');
      }
      if (errors.length) continue;

      try {
        item.account = accountInput({ ...data, role: 'student' });
        const existingRes = await pool.query(
          `select
            exists(select 1 from projexa.profiles where email = $1) as email,
            exists(select 1 from projexa.student_academics where enrollment = $2) as enrollment,
            ($3::text is not null and exists(select 1 from projexa.student_academics where roll_number = $3)) as "rollNumber"`,
          [item.account.email, item.account.enrollment, item.account.rollNumber],
        );
        const existing = existingRes.rows[0];
        if (existing.email) errors.push('Email already exists.');
        if (existing.enrollment) errors.push('Enrollment already exists.');
        if (existing.rollNumber) errors.push('Roll number already exists.');

        const sessionRes = await pool.query(
          `select id, semester
           from projexa.academic_sessions s
           where code = $1 and projexa.student_matches_session(s, $2, $3)`,
          [data.sessionCode.toUpperCase(), item.account.department, item.account.batch],
        );
        const session = sessionRes.rows[0];
        if (!session) {
          errors.push('Use an active session code matching this department and eligible batch.');
        } else {
          item.account.academicSessionId = session.id;
          if (!item.account.semester) item.account.semester = session.semester;
        }
      } catch (err) {
        if (!(err instanceof ApiError)) throw err;
        errors.push(err.message);
      }
    }

    return items;
  }

  return {
    templateCsv() {
      return `${EXTENDED_HEADINGS.join(',')}\r\nSample Student,student.name@institution.edu,CS2026999,26CS999,Computer Science,2026-A,CS-2026-S1\r\n`;
    },
    async preview(actor, payload) {
      const items = await validateRows(actor, payload);
      return items.map(({ line, data, errors }) => ({ line, data, errors }));
    },
    async commit(actor, payload) {
      const items = await validateRows(actor, payload);
      const results = [];
      for (const item of items) {
        const base = { line: item.line, email: item.data.email };
        if (item.errors.length) {
          results.push({ ...base, outcome: 'skipped', messages: item.errors });
          continue;
        }
        try {
          const account = await accountService.createUser(actor, item.account);
          results.push({ ...base, outcome: 'created', messages: [], ...account });
        } catch (err) {
          results.push({
            ...base,
            outcome: 'failed',
            messages: [
              err instanceof ApiError && err.status < 500
                ? err.message
                : 'Provisioning could not be confirmed.',
            ],
          });
        }
      }
      const created = results.filter((r) => r.outcome === 'created').length;
      const skipped = results.filter((r) => r.outcome === 'skipped').length;
      const failed = results.filter((r) => r.outcome === 'failed').length;
      return { created, skipped, failed, results };
    },

    mentorTemplateCsv() {
      return `${MENTOR_HEADINGS.join(',')}\r\nDr. Sample Mentor,mentor.name@institution.edu,Computer Science\r\n`;
    },

    async previewMentors(actor, payload) {
      const items = await validateMentorRows(actor, payload);
      return items.map(({ line, data, errors }) => ({ line, data, errors }));
    },

    async commitMentors(actor, payload) {
      const items = await validateMentorRows(actor, payload);
      const results = [];
      for (const item of items) {
        const base = { line: item.line, email: item.data.email };
        if (item.errors.length) {
          results.push({ ...base, outcome: 'skipped', messages: item.errors });
          continue;
        }
        try {
          const account = await accountService.createUser(actor, item.account);
          results.push({ ...base, outcome: 'created', messages: [], ...account });
        } catch (err) {
          results.push({
            ...base,
            outcome: 'failed',
            messages: [
              err instanceof ApiError && err.status < 500
                ? err.message
                : 'Provisioning could not be confirmed.',
            ],
          });
        }
      }
      return {
        created: results.filter((r) => r.outcome === 'created').length,
        skipped: results.filter((r) => r.outcome === 'skipped').length,
        failed: results.filter((r) => r.outcome === 'failed').length,
        results,
      };
    },
  };

  async function validateMentorRows(actor, payload) {
    requireAdmin(actor);
    const { headings, records } = parseCsv(payload?.csv, MENTOR_HEADINGS);
    const seenEmails = new Set();
    const items = records.map(({ line, record }) => {
      const data = Object.fromEntries(headings.map((key, index) => [key, (record[index] ?? '').trim()]));
      return { line, data, errors: [], account: null };
    });

    const existingEmails = new Set(
      (await pool.query(`select lower(email) as email from projexa.profiles`)).rows.map((r) => r.email),
    );
    const activeDepts = new Set(
      (
        await pool.query(`select lower(btrim(name)) as name from projexa.academic_departments where is_active = true`)
      ).rows.map((r) => r.name),
    );

    for (const item of items) {
      try {
        const account = accountInput({
          role: 'mentor',
          fullName: item.data.fullName,
          email: item.data.email,
          department: item.data.department,
        });
        item.account = account;
        if (seenEmails.has(account.email)) item.errors.push('Duplicate email in CSV.');
        seenEmails.add(account.email);
        if (existingEmails.has(account.email)) item.errors.push('An account with this email already exists.');
        if (account.department && activeDepts.size > 0 && !activeDepts.has(account.department.toLowerCase())) {
          item.errors.push('Department is not an active institutional department.');
        }
      } catch (err) {
        if (!(err instanceof ApiError)) throw err;
        item.errors.push(err.message);
      }
    }
    return items;
  }
}
