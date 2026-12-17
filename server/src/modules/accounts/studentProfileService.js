import { randomUUID } from 'node:crypto';
import { RESPONSIBILITY_TAGS } from '../teams/teamService.js';
import { requireStudent } from './authorization.js';
import { ApiError } from './validation.js';

export const AVATAR_MIME_TYPES = ['image/png', 'image/jpeg', 'image/webp'];
export const AVATAR_MAX_BYTES = 2 * 1024 * 1024;
export const LEADERSHIP_PREFERENCES = ['prefer_leader', 'prefer_member', 'either'];

const FORBIDDEN_STUDENT_FIELDS = [
  'fullName',
  'full_name',
  'email',
  'enrollment',
  'rollNumber',
  'roll_number',
  'department',
  'academicSessionId',
  'academic_session_id',
  'semester',
  'batch',
  'role',
  'status',
];

const invalid = (message) => new ApiError(400, 'VALIDATION_ERROR', message);

function assertNoHtmlTags(text, label) {
  if (/[<>]/.test(text)) {
    throw invalid(`${label} cannot contain HTML angle brackets.`);
  }
}

function normalizeTagList(input, label) {
  if (input === undefined) return undefined;
  if (!Array.isArray(input)) throw invalid(`${label} must be provided as a list.`);
  if (input.length > 20) throw invalid(`Enter at most 20 items for ${label.toLowerCase()}.`);
  const seen = new Set();
  const out = [];
  for (const raw of input) {
    if (typeof raw !== 'string') throw invalid(`${label} entries must be text.`);
    const clean = raw.trim();
    if (!clean) continue;
    assertNoHtmlTags(clean, label);
    if (clean.length > 50) throw invalid(`Each item in ${label.toLowerCase()} must be 50 characters or fewer.`);
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(clean);
    }
  }
  return out;
}

function normalizePreferredResponsibilities(input) {
  if (input === undefined) return undefined;
  if (!Array.isArray(input)) throw invalid('Preferred responsibilities must be provided as a list.');
  if (input.length > 12) throw invalid('Select at most 12 preferred responsibilities.');
  const seen = new Set();
  const out = [];
  for (const raw of input) {
    if (typeof raw !== 'string') throw invalid('Each preferred responsibility must be text.');
    const clean = raw.trim();
    if (!clean) continue;
    const match = RESPONSIBILITY_TAGS.find((tag) => tag.toLowerCase() === clean.toLowerCase());
    if (!match) {
      throw invalid(`Unsupported responsibility "${clean}". Choose from approved project responsibilities.`);
    }
    if (!seen.has(match)) {
      seen.add(match);
      out.push(match);
    }
  }
  return out;
}

export function computeProfileCompletion(sp) {
  const checks = [
    ['Profile picture', Boolean(sp?.hasAvatar)],
    ['Technical skills', Array.isArray(sp?.technicalSkills) && sp.technicalSkills.length > 0],
    ['Programming languages', Array.isArray(sp?.programmingLanguages) && sp.programmingLanguages.length > 0],
    ['Soft skills', Array.isArray(sp?.softSkills) && sp.softSkills.length > 0],
    ['Experience', typeof sp?.experience === 'string' && sp.experience.trim().length > 0],
    ['Areas of interest', typeof sp?.interests === 'string' && sp.interests.trim().length > 0],
    ['Leadership preference', sp?.leadershipPreference !== null && sp?.leadershipPreference !== undefined],
    [
      'General responsibility preferences',
      Array.isArray(sp?.preferredResponsibilities) && sp.preferredResponsibilities.length > 0,
    ],
    ['Professional links', Boolean(sp?.githubUrl || sp?.portfolioUrl)],
  ];
  const completedSections = checks.filter(([, ok]) => ok).map(([label]) => label);
  const missingSections = checks.filter(([, ok]) => !ok).map(([label]) => label);
  const percentage = Math.round((completedSections.length / checks.length) * 100);
  return { percentage, completedSections, missingSections };
}

function normalizeText(value, label, maxLen) {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw invalid(`${label} must be text.`);
  const clean = value.trim();
  assertNoHtmlTags(clean, label);
  if (clean.length > maxLen) throw invalid(`${label} must be ${maxLen} characters or fewer.`);
  return clean;
}

function normalizeSafeUrl(value, label) {
  if (value === undefined) return undefined;
  if (typeof value !== 'string') throw invalid(`${label} must be text.`);
  const clean = value.trim();
  if (!clean) return '';
  if (clean.length > 300) throw invalid(`${label} must be 300 characters or fewer.`);
  let parsed;
  try {
    parsed = new URL(clean);
  } catch {
    throw invalid(`Enter a valid http:// or https:// URL for ${label.toLowerCase()}.`);
  }
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw invalid(`${label} must use http:// or https://.`);
  }
  return parsed.toString();
}

export function validateAvatarBytes(buffer, contentType) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw invalid('Upload a non-empty PNG, JPEG, or WebP photograph.');
  }
  if (buffer.length > AVATAR_MAX_BYTES) {
    throw new ApiError(413, 'FILE_TOO_LARGE', 'Profile photographs must be 2 MB or smaller.');
  }
  if (contentType === 'image/png') {
    const pngSig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    if (buffer.length < 8 || !buffer.subarray(0, 8).equals(pngSig)) {
      throw invalid('File contents do not match a valid PNG image.');
    }
    return 'png';
  }
  if (contentType === 'image/jpeg') {
    if (buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8 || buffer[2] !== 0xff) {
      throw invalid('File contents do not match a valid JPEG image.');
    }
    return 'jpg';
  }
  if (contentType === 'image/webp') {
    if (
      buffer.length < 12 ||
      buffer.subarray(0, 4).toString('ascii') !== 'RIFF' ||
      buffer.subarray(8, 12).toString('ascii') !== 'WEBP'
    ) {
      throw invalid('File contents do not match a valid WebP image.');
    }
    return 'webp';
  }
  throw invalid('Choose a PNG, JPEG, or WebP image.');
}

export function createStudentProfileService(pool, storage = null) {
  async function loadBaseProfile(id) {
    const res = await pool.query(
      `select
        p.id,
        p.email,
        p.full_name as "fullName",
        p.role::text as role,
        p.status::text as status,
        p.must_change_password as "mustChangePassword",
        p.created_at as "createdAt",
        sa.enrollment,
        sa.roll_number as "rollNumber",
        sa.department,
        sa.academic_session_id as "academicSessionId",
        s.label as "academicSession",
        s.academic_year as "academicYear",
        coalesce(sa.semester, s.semester) as "semester",
        sa.batch
       from projexa.profiles p
       left join projexa.student_academics sa on sa.profile_id = p.id
       left join projexa.academic_sessions s on s.id = sa.academic_session_id
       where p.id = $1`,
      [id],
    );
    return res.rows[0] ?? null;
  }

  async function buildStudentProfileView(studentId) {
    const res = await pool.query(
      `select
         technical_skills as "technicalSkills",
         programming_languages as "programmingLanguages",
         soft_skills as "softSkills",
         experience,
         interests,
         leadership_preference as "leadershipPreference",
         coalesce(preferred_responsibilities, '{}'::text[]) as "preferredResponsibilities",
         github_url as "githubUrl",
         portfolio_url as "portfolioUrl",
         avatar_object_key as "avatarObjectKey",
         updated_at as "updatedAt"
       from projexa.student_profiles
       where student_id = $1`,
      [studentId],
    );
    const row = res.rows[0];
    const hasAvatar = Boolean(row?.avatarObjectKey);
    const view = {
      technicalSkills: row?.technicalSkills ?? [],
      programmingLanguages: row?.programmingLanguages ?? [],
      softSkills: row?.softSkills ?? [],
      experience: row?.experience ?? '',
      interests: row?.interests ?? '',
      leadershipPreference: row?.leadershipPreference ?? null,
      preferredResponsibilities: row?.preferredResponsibilities ?? [],
      githubUrl: row?.githubUrl ?? '',
      portfolioUrl: row?.portfolioUrl ?? '',
      hasAvatar,
      avatarUrl: hasAvatar ? '/api/v1/me/profile/avatar' : null,
      updatedAt: row?.updatedAt ?? null,
    };
    return {
      ...view,
      completion: computeProfileCompletion(view),
    };
  }

  return {
    async getMyProfile(actor) {
      const profile = await loadBaseProfile(actor.id);
      if (!profile) throw new ApiError(404, 'NOT_FOUND', 'Profile not found.');
      if (actor.role !== 'student') {
        return { profile, studentProfile: null };
      }
      const studentProfile = await buildStudentProfileView(actor.id);
      return { profile, studentProfile };
    },

    async updateMyProfile(actor, body = {}) {
      requireStudent(actor, 'Only students can update a student personal profile.');
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw invalid('Supply valid profile details.');
      }
      for (const forbiddenKey of FORBIDDEN_STUDENT_FIELDS) {
        if (Object.hasOwn(body, forbiddenKey)) {
          throw new ApiError(
            403,
            'FORBIDDEN',
            'Official academic and account fields are read-only and managed by Admin.',
          );
        }
      }

      const tech = normalizeTagList(body.technicalSkills, 'Technical skills');
      const langs = normalizeTagList(body.programmingLanguages, 'Programming languages');
      const soft = normalizeTagList(body.softSkills, 'Soft skills');
      const preferredResponsibilities = normalizePreferredResponsibilities(body.preferredResponsibilities);
      const experience = normalizeText(body.experience, 'Experience', 1500);
      const interests = normalizeText(body.interests, 'Areas of interest', 1000);
      const githubUrl = normalizeSafeUrl(body.githubUrl, 'GitHub URL');
      const portfolioUrl = normalizeSafeUrl(body.portfolioUrl, 'Portfolio URL');

      let leadershipPreference;
      if (body.leadershipPreference !== undefined) {
        if (body.leadershipPreference === null || body.leadershipPreference === '') {
          leadershipPreference = null;
        } else if (LEADERSHIP_PREFERENCES.includes(body.leadershipPreference)) {
          leadershipPreference = body.leadershipPreference;
        } else {
          throw invalid('Choose a supported leadership preference option.');
        }
      }

      const client = await pool.connect();
      try {
        await client.query('begin');
        const existingRes = await client.query(
          `select * from projexa.student_profiles where student_id = $1 for update`,
          [actor.id],
        );
        const existing = existingRes.rows[0];
        const merged = {
          technicalSkills: tech !== undefined ? tech : (existing?.technical_skills ?? []),
          programmingLanguages: langs !== undefined ? langs : (existing?.programming_languages ?? []),
          softSkills: soft !== undefined ? soft : (existing?.soft_skills ?? []),
          experience: experience !== undefined ? experience : (existing?.experience ?? ''),
          interests: interests !== undefined ? interests : (existing?.interests ?? ''),
          leadershipPreference:
            leadershipPreference !== undefined
              ? leadershipPreference
              : (existing?.leadership_preference ?? null),
          preferredResponsibilities:
            preferredResponsibilities !== undefined
              ? preferredResponsibilities
              : (existing?.preferred_responsibilities ?? []),
          githubUrl: githubUrl !== undefined ? githubUrl : (existing?.github_url ?? ''),
          portfolioUrl: portfolioUrl !== undefined ? portfolioUrl : (existing?.portfolio_url ?? ''),
        };

        await client.query(
          `insert into projexa.student_profiles (
             student_id, technical_skills, programming_languages, soft_skills,
             experience, interests, leadership_preference, preferred_responsibilities, github_url, portfolio_url, updated_at
           ) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, now())
           on conflict (student_id) do update set
             technical_skills = excluded.technical_skills,
             programming_languages = excluded.programming_languages,
             soft_skills = excluded.soft_skills,
             experience = excluded.experience,
             interests = excluded.interests,
             leadership_preference = excluded.leadership_preference,
             preferred_responsibilities = excluded.preferred_responsibilities,
             github_url = excluded.github_url,
             portfolio_url = excluded.portfolio_url,
             updated_at = now()`,
          [
            actor.id,
            merged.technicalSkills,
            merged.programmingLanguages,
            merged.softSkills,
            merged.experience,
            merged.interests,
            merged.leadershipPreference,
            merged.preferredResponsibilities,
            merged.githubUrl,
            merged.portfolioUrl,
          ],
        );
        await client.query('commit');
      } catch (err) {
        await client.query('rollback');
        throw err;
      } finally {
        client.release();
      }

      return this.getMyProfile(actor);
    },

    async uploadAvatar(actor, buffer, contentType) {
      requireStudent(actor, 'Only students can upload a student profile photograph.');
      if (!storage) {
        throw new ApiError(503, 'STORAGE_UNAVAILABLE', 'Profile photograph storage is unavailable.');
      }
      const cleanType = typeof contentType === 'string' ? contentType.split(';')[0].trim().toLowerCase() : '';
      const ext = validateAvatarBytes(buffer, cleanType);
      const objectKey = `avatars/${actor.id}/${randomUUID()}.${ext}`;

      await storage.put(objectKey, buffer, cleanType);

      const oldRes = await pool.query(
        `select avatar_object_key as key from projexa.student_profiles where student_id = $1`,
        [actor.id],
      );
      const oldKey = oldRes.rows[0]?.key ?? null;

      await pool.query(
        `insert into projexa.student_profiles (
           student_id, avatar_object_key, avatar_mime_type, avatar_size_bytes, avatar_updated_at, updated_at
         ) values ($1, $2, $3, $4, now(), now())
         on conflict (student_id) do update set
           avatar_object_key = excluded.avatar_object_key,
           avatar_mime_type = excluded.avatar_mime_type,
           avatar_size_bytes = excluded.avatar_size_bytes,
           avatar_updated_at = now(),
           updated_at = now()`,
        [actor.id, objectKey, cleanType, buffer.length],
      );

      if (oldKey && oldKey !== objectKey) {
        await storage.remove(oldKey).catch(() => {});
      }
      return this.getMyProfile(actor);
    },

    async removeAvatar(actor) {
      requireStudent(actor, 'Only students can remove a student profile photograph.');
      const res = await pool.query(
        `update projexa.student_profiles
         set avatar_object_key = null, avatar_mime_type = null, avatar_size_bytes = null, avatar_updated_at = null, updated_at = now()
         where student_id = $1
         returning avatar_object_key`,
        [actor.id],
      );
      if (storage && res.rows[0]?.avatar_object_key) {
        await storage.remove(res.rows[0].avatar_object_key).catch(() => {});
      }
      return this.getMyProfile(actor);
    },

    async getMyAvatar(actor) {
      requireStudent(actor, 'Only students can access this profile photograph.');
      if (!storage) {
        throw new ApiError(503, 'STORAGE_UNAVAILABLE', 'Profile photograph storage is unavailable.');
      }
      const res = await pool.query(
        `select avatar_object_key as key, avatar_mime_type as "mimeType"
         from projexa.student_profiles
         where student_id = $1`,
        [actor.id],
      );
      const row = res.rows[0];
      if (!row?.key) throw new ApiError(404, 'NOT_FOUND', 'No profile photograph uploaded.');
      const buffer = await storage.get(row.key);
      return { buffer, mimeType: row.mimeType || 'image/png' };
    },
  };
}
