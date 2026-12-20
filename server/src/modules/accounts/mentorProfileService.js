import { randomUUID } from 'node:crypto';
import { requireMentor, requireStudent } from './authorization.js';
import {
  AVATAR_MAX_BYTES,
  AVATAR_MIME_TYPES,
  normalizeSafeUrl,
  normalizeTagList,
  normalizeText,
  validateAvatarBytes,
} from './studentProfileService.js';
import { ApiError, uuidParam } from './validation.js';

const FORBIDDEN_MENTOR_FIELDS = [
  'fullName',
  'full_name',
  'email',
  'department',
  'employeeId',
  'employee_id',
  'role',
  'status',
  'mustChangePassword',
  'must_change_password',
];

const invalid = (message) => new ApiError(400, 'VALIDATION_ERROR', message);

export function createMentorProfileService(pool, storage = null) {
  async function loadBaseMentor(id) {
    const res = await pool.query(
      `select
         id,
         email,
         full_name as "fullName",
         role::text as role,
         status::text as status,
         created_at as "createdAt"
       from projexa.profiles
       where id = $1`,
      [id],
    );
    const row = res.rows[0];
    if (!row) return null;
    return {
      ...row,
      department: 'Institutional',
    };
  }

  async function buildMentorProfileView(mentorId, avatarUrl = '/api/v1/mentor/profile/avatar') {
    const res = await pool.query(
      `select
         designation,
         qualifications,
         technical_expertise as "technicalExpertise",
         specialization,
         teaching_experience as "teachingExperience",
         industry_experience as "industryExperience",
         bio,
         contact_details as "contactDetails",
         github_url as "githubUrl",
         linkedin_url as "linkedinUrl",
         avatar_object_key as "avatarObjectKey",
         updated_at as "updatedAt"
       from projexa.mentor_profiles
       where mentor_id = $1`,
      [mentorId],
    );
    const row = res.rows[0];
    const hasAvatar = Boolean(row?.avatarObjectKey);
    return {
      designation: row?.designation ?? '',
      qualifications: row?.qualifications ?? '',
      technicalExpertise: row?.technicalExpertise ?? [],
      specialization: row?.specialization ?? '',
      teachingExperience: row?.teachingExperience ?? '',
      industryExperience: row?.industryExperience ?? '',
      bio: row?.bio ?? '',
      contactDetails: row?.contactDetails ?? '',
      githubUrl: row?.githubUrl ?? '',
      linkedinUrl: row?.linkedinUrl ?? '',
      hasAvatar,
      avatarUrl: hasAvatar ? avatarUrl : null,
      updatedAt: row?.updatedAt ?? null,
    };
  }

  async function resolveAssignedMentorId(studentId) {
    const res = await pool.query(
      `select t.mentor_id as "mentorId"
       from projexa.team_memberships tm
       join projexa.teams t on t.id = tm.team_id
       where tm.student_id = $1 and tm.ended_at is null
       union all
       select t.mentor_id as "mentorId"
       from projexa.team_invitations ti
       join projexa.teams t on t.id = ti.team_id
       where ti.student_id = $1 and ti.state = 'accepted' and ti.consumed_at is null
       limit 1`,
      [studentId],
    );
    return res.rows[0]?.mentorId ?? null;
  }

  return {
    async getMyMentorProfile(actor) {
      requireMentor(actor, 'Mentor access is required.');
      const profile = await loadBaseMentor(actor.id);
      if (!profile) throw new ApiError(404, 'NOT_FOUND', 'Mentor profile not found.');
      const mentorProfile = await buildMentorProfileView(actor.id);
      return { profile, mentorProfile };
    },

    async updateMyMentorProfile(actor, body = {}) {
      requireMentor(actor, 'Only mentors can update a mentor professional profile.');
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        throw invalid('Supply valid profile details.');
      }
      for (const forbiddenKey of FORBIDDEN_MENTOR_FIELDS) {
        if (Object.hasOwn(body, forbiddenKey)) {
          throw new ApiError(
            403,
            'FORBIDDEN',
            'Official institutional and account fields are read-only and managed by Admin.',
          );
        }
      }

      const designation = normalizeText(body.designation, 'Designation', 120);
      const qualifications = normalizeText(body.qualifications, 'Qualifications', 250);
      const technicalExpertise = normalizeTagList(body.technicalExpertise, 'Technical expertise');
      const specialization = normalizeText(body.specialization, 'Specialization', 250);
      const teachingExperience = normalizeText(body.teachingExperience, 'Teaching experience', 1500);
      const industryExperience = normalizeText(body.industryExperience, 'Industry experience', 1500);
      const bio = normalizeText(body.bio, 'Professional biography', 1500);
      const contactDetails = normalizeText(body.contactDetails, 'Professional contact details', 300);
      const githubUrl = normalizeSafeUrl(body.githubUrl, 'GitHub URL');
      const linkedinUrl = normalizeSafeUrl(body.linkedinUrl, 'LinkedIn URL');

      const current = await buildMentorProfileView(actor.id);
      const next = {
        designation: designation ?? current.designation,
        qualifications: qualifications ?? current.qualifications,
        technicalExpertise: technicalExpertise ?? current.technicalExpertise,
        specialization: specialization ?? current.specialization,
        teachingExperience: teachingExperience ?? current.teachingExperience,
        industryExperience: industryExperience ?? current.industryExperience,
        bio: bio ?? current.bio,
        contactDetails: contactDetails ?? current.contactDetails,
        githubUrl: githubUrl ?? current.githubUrl,
        linkedinUrl: linkedinUrl ?? current.linkedinUrl,
      };

      await pool.query(
        `insert into projexa.mentor_profiles (
           mentor_id, designation, qualifications, technical_expertise, specialization,
           teaching_experience, industry_experience, bio, contact_details, github_url, linkedin_url, updated_at
         ) values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, now())
         on conflict (mentor_id) do update set
           designation = excluded.designation,
           qualifications = excluded.qualifications,
           technical_expertise = excluded.technical_expertise,
           specialization = excluded.specialization,
           teaching_experience = excluded.teaching_experience,
           industry_experience = excluded.industry_experience,
           bio = excluded.bio,
           contact_details = excluded.contact_details,
           github_url = excluded.github_url,
           linkedin_url = excluded.linkedin_url,
           updated_at = now()`,
        [
          actor.id,
          next.designation,
          next.qualifications,
          next.technicalExpertise,
          next.specialization,
          next.teachingExperience,
          next.industryExperience,
          next.bio,
          next.contactDetails,
          next.githubUrl,
          next.linkedinUrl,
        ],
      );

      return this.getMyMentorProfile(actor);
    },

    async uploadMentorAvatar(actor, buffer, contentType) {
      requireMentor(actor, 'Only mentors can upload a mentor profile photograph.');
      if (!storage) {
        throw new ApiError(503, 'STORAGE_UNAVAILABLE', 'Profile photograph storage is not configured.');
      }
      const mime = typeof contentType === 'string' ? contentType.split(';')[0].trim().toLowerCase() : '';
      const ext = validateAvatarBytes(buffer, mime);
      const objectKey = `avatars/mentors/${actor.id}/${randomUUID()}.${ext}`;

      const prevRes = await pool.query(
        'select avatar_object_key as "avatarObjectKey" from projexa.mentor_profiles where mentor_id = $1',
        [actor.id],
      );
      const prevKey = prevRes.rows[0]?.avatarObjectKey ?? null;

      await storage.put(objectKey, buffer, mime);

      await pool.query(
        `insert into projexa.mentor_profiles (
           mentor_id, avatar_object_key, avatar_mime_type, avatar_size_bytes, avatar_updated_at, updated_at
         ) values ($1, $2, $3, $4, now(), now())
         on conflict (mentor_id) do update set
           avatar_object_key = excluded.avatar_object_key,
           avatar_mime_type = excluded.avatar_mime_type,
           avatar_size_bytes = excluded.avatar_size_bytes,
           avatar_updated_at = now(),
           updated_at = now()`,
        [actor.id, objectKey, mime, buffer.length],
      );

      if (prevKey && prevKey !== objectKey) {
        await storage.remove(prevKey).catch(() => {});
      }

      return this.getMyMentorProfile(actor);
    },

    async removeMentorAvatar(actor) {
      requireMentor(actor, 'Only mentors can remove their profile photograph.');
      const prevRes = await pool.query(
        'select avatar_object_key as "avatarObjectKey" from projexa.mentor_profiles where mentor_id = $1',
        [actor.id],
      );
      const prevKey = prevRes.rows[0]?.avatarObjectKey ?? null;
      await pool.query(
        `update projexa.mentor_profiles
         set avatar_object_key = null,
             avatar_mime_type = null,
             avatar_size_bytes = null,
             avatar_updated_at = null,
             updated_at = now()
         where mentor_id = $1`,
        [actor.id],
      );
      if (prevKey && storage) {
        await storage.remove(prevKey).catch(() => {});
      }
      return this.getMyMentorProfile(actor);
    },

    async getMentorAvatar(actor, targetMentorId = null) {
      if (!storage) throw new ApiError(503, 'STORAGE_UNAVAILABLE', 'Storage is not configured.');
      let mentorId = actor.id;
      if (targetMentorId) {
        mentorId = uuidParam(targetMentorId, 'Mentor ID');
        if (actor.role === 'student') {
          const assignedMentorId = await resolveAssignedMentorId(actor.id);
          if (assignedMentorId !== mentorId) {
            throw new ApiError(403, 'FORBIDDEN', 'You may only view your assigned mentor profile.');
          }
        } else if (actor.role === 'mentor' && actor.id !== mentorId) {
          throw new ApiError(403, 'FORBIDDEN', 'Access is denied.');
        }
      } else if (actor.role === 'student') {
        const assignedMentorId = await resolveAssignedMentorId(actor.id);
        if (!assignedMentorId) {
          throw new ApiError(404, 'NOT_FOUND', 'No assigned mentor found.');
        }
        mentorId = assignedMentorId;
      } else {
        requireMentor(actor);
      }

      const res = await pool.query(
        `select avatar_object_key as "objectKey", avatar_mime_type as "mimeType"
         from projexa.mentor_profiles
         where mentor_id = $1`,
        [mentorId],
      );
      const row = res.rows[0];
      if (!row?.objectKey) throw new ApiError(404, 'NOT_FOUND', 'Profile photograph not found.');
      const buffer = await storage.get(row.objectKey);
      return { buffer, mimeType: row.mimeType || 'image/png' };
    },

    async getAssignedMentorProfileForStudent(actor) {
      requireStudent(actor, 'Student access is required.');
      const mentorId = await resolveAssignedMentorId(actor.id);
      if (!mentorId) {
        throw new ApiError(404, 'NOT_FOUND', 'No assigned mentor found.');
      }
      return this.getAuthorizedMentorPublicProfile(actor, mentorId);
    },

    async getAuthorizedMentorPublicProfile(actor, mentorIdRaw) {
      const mentorId = uuidParam(mentorIdRaw, 'Mentor ID');
      if (actor.role === 'student') {
        const assignedMentorId = await resolveAssignedMentorId(actor.id);
        if (assignedMentorId !== mentorId) {
          throw new ApiError(403, 'FORBIDDEN', 'You may only view your assigned mentor profile.');
        }
      } else if (actor.role === 'mentor' && actor.id !== mentorId) {
        throw new ApiError(403, 'FORBIDDEN', 'You may only view your own mentor profile.');
      } else if (!['student', 'mentor', 'admin'].includes(actor.role)) {
        throw new ApiError(403, 'FORBIDDEN', 'Access is denied.');
      }

      const res = await pool.query(
        `select id, full_name as "fullName", email
         from projexa.profiles
         where id = $1 and role = 'mentor'`,
        [mentorId],
      );
      const base = res.rows[0];
      if (!base) throw new ApiError(404, 'NOT_FOUND', 'Mentor not found.');

      const avatarEndpoint =
        actor.role === 'student' ? '/api/v1/student/team/mentor/avatar' : `/api/v1/mentors/${mentorId}/avatar`;
      const prof = await buildMentorProfileView(mentorId, avatarEndpoint);
      return {
        id: base.id,
        fullName: base.fullName,
        email: base.email,
        department: 'Institutional',
        ...prof,
      };
    },
  };
}

export { AVATAR_MAX_BYTES, AVATAR_MIME_TYPES };
