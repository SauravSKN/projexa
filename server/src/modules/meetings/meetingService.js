import { randomUUID } from 'node:crypto';
import { ApiError, uuidParam } from '../accounts/validation.js';
import { recordAuditEvent } from '../audit/auditHelper.js';
import { notifyMany } from '../notifications/notificationService.js';
import { safeRecordTeamSnapshot } from '../progress/progressService.js';
import {
  actionItemInput,
  attendanceEntriesInput,
  attendanceStatusValue,
  cleanText,
  journalBodyInput,
  meetingScheduleBody,
  studentMeetingRequestBody,
} from './meetingValidation.js';

const invalid = (msg) => new ApiError(400, 'VALIDATION_ERROR', msg);
const forbidden = (msg = 'You do not have permission for this meeting action.') =>
  new ApiError(403, 'FORBIDDEN', msg);
const notFound = (msg = 'Meeting resource not found.') => new ApiError(404, 'NOT_FOUND', msg);
const conflict = (msg) => new ApiError(409, 'CONFLICT', msg);

const IST_OFFSET_MS = 5.5 * 3_600_000;

function formatIstParts(dateInput) {
  const d = new Date(new Date(dateInput).getTime() + IST_OFFSET_MS);
  const iso = d.toISOString();
  return {
    dateIst: iso.slice(0, 10),
    startTimeIst: iso.slice(11, 16),
  };
}

function calcPercent(present, eligible) {
  if (!eligible || eligible <= 0) return null;
  return Number(((present / eligible) * 100).toFixed(2));
}

export function createMeetingService(pool, storage = null) {
  async function withTx(fn) {
    const client = await pool.connect();
    try {
      await client.query('begin');
      const result = await fn(client);
      await client.query('commit');
      return result;
    } catch (err) {
      await client.query('rollback');
      throw err;
    } finally {
      client.release();
    }
  }

  async function loadTeamContext(db, actor, teamId, { forWrite = false, lock = false } = {}) {
    const tId = uuidParam(teamId, 'Team ID');
    const lockSql = lock ? 'for update of t' : '';
    const res = await db.query(
      `select t.id, t.name, t.mentor_id, t.session_id, t.leader_id, t.state as team_state,
              s.label as session_label, s.department, s.state::text as session_state,
              m.full_name as mentor_name,
              p.id as project_id, coalesce(pv.proposal->>'title', p.title) as project_title, p.approved_version_id
       from projexa.teams t
       join projexa.academic_sessions s on s.id = t.session_id
       join projexa.profiles m on m.id = t.mentor_id
       left join projexa.projects p on p.team_id = t.id
       left join projexa.project_versions pv on pv.id = p.approved_version_id
       where t.id = $1
       ${lockSql}`,
      [tId],
    );
    const ctx = res.rows[0];
    if (!ctx) throw notFound('Team not found.');

    if (actor.role === 'student') {
      const mem = await db.query(
        `select 1 from projexa.team_memberships where team_id = $1 and student_id = $2 and ended_at is null`,
        [ctx.id, actor.id],
      );
      if (mem.rows.length === 0) {
        if (forWrite) throw forbidden('You are not an active member of this team.');
        const past = await db.query(
          `select 1 from projexa.meeting_participants mp
           join projexa.meetings mt on mt.id = mp.meeting_id
           where mt.team_id = $1 and mp.student_id = $2 limit 1`,
          [ctx.id, actor.id],
        );
        if (past.rows.length === 0) throw forbidden('You do not have access to this team\'s meetings.');
      }
    } else if (actor.role === 'mentor') {
      if (ctx.mentor_id !== actor.id) {
        throw forbidden('You are not the assigned mentor for this team.');
      }
    } else if (actor.role === 'admin') {
      if (forWrite) {
        throw forbidden('Administrators have read-only monitoring access for meetings and attendance.');
      }
    } else {
      throw forbidden();
    }

    if (forWrite && ctx.session_state !== 'active') {
      throw conflict('Academic session is closed. Meeting changes are disabled.');
    }

    return ctx;
  }

  async function validateProjectAndMilestone(db, ctx, projectId, milestoneId) {
    let resolvedProjectId = projectId ?? null;
    if (resolvedProjectId) {
      if (ctx.project_id !== resolvedProjectId) {
        throw invalid('Selected project does not belong to this team.');
      }
    } else if (milestoneId) {
      resolvedProjectId = ctx.project_id ?? null;
    }

    if (milestoneId) {
      if (!resolvedProjectId) {
        throw invalid('A milestone requires an associated approved project.');
      }
      const msRes = await db.query(
        `select id from projexa.milestones where id = $1 and project_id = $2`,
        [milestoneId, resolvedProjectId],
      );
      if (msRes.rows.length === 0) {
        throw invalid('Selected milestone does not belong to this team\'s project.');
      }
    }

    return { projectId: resolvedProjectId, milestoneId: milestoneId ?? null };
  }

  async function getActiveMemberIds(db, teamId) {
    const res = await db.query(
      `select tm.student_id
       from projexa.team_memberships tm
       join projexa.profiles p on p.id = tm.student_id
       where tm.team_id = $1 and tm.ended_at is null and p.status = 'active'`,
      [teamId],
    );
    return res.rows.map((r) => r.student_id);
  }

  async function checkScheduleConflicts(db, { mentorId, studentIds, startsAt, endsAt, excludeMeetingId = null }) {
    const sIds = [...new Set((studentIds ?? []).filter(Boolean))];
    const res = await db.query(
      `select distinct m.id, m.title, m.starts_at, m.ends_at,
              t.mentor_id = $1 as mentor_hit,
              array_remove(array_agg(distinct mp.student_id) filter (where mp.removed_at is null and mp.student_id = any($2::uuid[])), null) as student_hits
       from projexa.meetings m
       join projexa.teams t on t.id = m.team_id
       left join projexa.meeting_participants mp on mp.meeting_id = m.id
       where m.state = 'scheduled'
         and ($5::uuid is null or m.id <> $5)
         and m.starts_at < $4::timestamptz
         and m.ends_at > $3::timestamptz
         and (
           t.mentor_id = $1
           or exists(
             select 1 from projexa.meeting_participants mp2
             where mp2.meeting_id = m.id and mp2.removed_at is null and mp2.student_id = any($2::uuid[])
           )
         )
       group by m.id, m.title, m.starts_at, m.ends_at, t.mentor_id`,
      [mentorId, sIds, startsAt.toISOString(), endsAt.toISOString(), excludeMeetingId],
    );
    if (res.rows.length > 0) {
      const hit = res.rows[0];
      const parts = formatIstParts(hit.starts_at);
      throw conflict(
        `Scheduling conflict with "${hit.title}" on ${parts.dateIst} at ${parts.startTimeIst} IST.`,
      );
    }
  }

  async function notifyMeetingUsers(db, recipients, { eventType, title, message, meetingId, hrefRoleMap = null, priority = 'normal', dedupKey = null }) {
    const unique = [...new Set((recipients ?? []).filter(Boolean))];
    if (!unique.length) return;
    await notifyMany(
      db,
      unique.map((uid) => ({
        recipientId: uid,
        eventType,
        category: 'meeting',
        priority,
        title,
        message,
        entityType: 'meeting',
        entityId: meetingId,
        dedupKey: dedupKey ? `${dedupKey}:${uid}` : null,
        href: hrefRoleMap?.[uid] ?? `/student/meetings?item=${meetingId}`,
      })),
    );
  }

  async function recordMeetingEvent(db, actor, ctx, { kind, summary, reason = null, meetingId, extra = {} }) {
    await db.query(
      `insert into projexa.workflow_events(team_id, project_id, actor_id, kind, summary, reason, details)
       values($1, $2, $3, $4, $5, $6, $7::jsonb)`,
      [
        ctx.id,
        ctx.project_id ?? null,
        actor.id,
        kind,
        summary,
        reason,
        JSON.stringify({ meetingId, ...extra }),
      ],
    );
  }

  async function syncUpcomingReminders(actor) {
    if (!['student', 'mentor'].includes(actor.role)) return;
    try {
      const q =
        actor.role === 'mentor'
          ? `select m.id, m.title, m.starts_at, m.mode
             from projexa.meetings m
             join projexa.teams t on t.id = m.team_id
             where t.mentor_id = $1
               and m.state = 'scheduled'
               and m.starts_at > now()
               and m.starts_at <= now() + interval '24 hours'`
          : `select m.id, m.title, m.starts_at, m.mode
             from projexa.meetings m
             join projexa.meeting_participants mp on mp.meeting_id = m.id
             where mp.student_id = $1
               and mp.removed_at is null
               and m.state = 'scheduled'
               and m.starts_at > now()
               and m.starts_at <= now() + interval '24 hours'`;
      const res = await pool.query(q, [actor.id]);
      if (res.rows.length === 0) return;
      await notifyMany(
        pool,
        res.rows.map((m) => {
          const ist = formatIstParts(m.starts_at);
          return {
            recipientId: actor.id,
            eventType: 'MEETING_REMINDER',
            category: 'meeting',
            priority: 'important',
            title: 'Upcoming meeting reminder',
            message: `"${m.title}" (${m.mode}) starts on ${ist.dateIst} at ${ist.startTimeIst} IST.`,
            entityType: 'meeting',
            entityId: m.id,
            dedupKey: `mtg-rem:${m.id}:${actor.id}`,
            href: `/${actor.role}/meetings?item=${m.id}`,
          };
        }),
      );
    } catch {
      // Non-fatal reminder sync
    }
  }

  async function hydrateMeetings(db, actor, meetingRows) {
    if (!meetingRows.length) return [];
    const ids = meetingRows.map((m) => m.id);

    const [partRes, attRes, corrRes, histRes, schedHistRes, journalRes, jVerRes, notesRes, actionRes, attachRes, verifRes, reportRes, reportVerRes] =
      await Promise.all([
        db.query(
          `select mp.meeting_id, mp.student_id as "studentId", p.full_name as name,
                  sa.enrollment, sa.roll_number as "rollNumber",
                  mp.removed_at::text as "removedAt", mp.removed_reason as "removedReason"
           from projexa.meeting_participants mp
           join projexa.profiles p on p.id = mp.student_id
           left join projexa.student_academics sa on sa.profile_id = p.id
           where mp.meeting_id = any($1::uuid[])
           order by p.full_name asc`,
          [ids],
        ),
        db.query(
          `select ma.meeting_id, ma.student_id as "studentId", ma.status, ma.remarks,
                  ma.recorded_at::text as "recordedAt", ma.revision, rec.full_name as "recorderName"
           from projexa.meeting_attendance ma
           join projexa.profiles rec on rec.id = ma.recorded_by
           where ma.meeting_id = any($1::uuid[])`,
          [ids],
        ),
        db.query(
          `select r.id, r.meeting_id as "meetingId", m.title as "meetingTitle",
                  r.student_id as "studentId", st.full_name as "studentName",
                  r.previous_status as "previousStatus", r.requested_status as "requestedStatus",
                  r.attendance_revision as "attendanceRevision", r.reason, r.state,
                  rv.full_name as "reviewerName", r.decision_reason as "decisionReason",
                  r.created_at::text as "createdAt", r.decided_at::text as "decidedAt"
           from projexa.attendance_correction_requests r
           join projexa.meetings m on m.id = r.meeting_id
           join projexa.profiles st on st.id = r.student_id
           left join projexa.profiles rv on rv.id = r.reviewer_id
           where r.meeting_id = any($1::uuid[])
           order by r.created_at desc`,
          [ids],
        ),
        db.query(
          `select h.id, h.meeting_id as "meetingId", h.student_id as "studentId",
                  st.full_name as "studentName", h.previous_status as "previousStatus",
                  h.new_status as "newStatus", a.full_name as "actorName",
                  h.reason, h.remarks, h.created_at::text as "createdAt"
           from projexa.attendance_history h
           join projexa.profiles st on st.id = h.student_id
           join projexa.profiles a on a.id = h.actor_id
           where h.meeting_id = any($1::uuid[])
           order by h.created_at desc`,
          [ids],
        ),
        db.query(
          `select sh.id, sh.meeting_id, sh.change_type as "changeType",
                  sh.before_value as "beforeValue", sh.after_value as "afterValue",
                  sh.reason, a.full_name as "actorName", sh.created_at::text as "createdAt"
           from projexa.meeting_schedule_history sh
           join projexa.profiles a on a.id = sh.actor_id
           where sh.meeting_id = any($1::uuid[])
           order by sh.created_at desc`,
          [ids],
        ),
        db.query(
          `select j.*, a.full_name as "authorName"
           from projexa.meeting_journals j
           join projexa.profiles a on a.id = j.author_id
           where j.meeting_id = any($1::uuid[])`,
          [ids],
        ),
        db.query(
          `select jv.*, j.meeting_id, a.full_name as "actorName"
           from projexa.meeting_journal_versions jv
           join projexa.meeting_journals j on j.id = jv.journal_id
           join projexa.profiles a on a.id = jv.actor_id
           where j.meeting_id = any($1::uuid[])
           order by jv.version desc`,
          [ids],
        ),
        actor.role === 'student'
          ? db.query(
              `select meeting_id, content from projexa.student_meeting_notes
               where meeting_id = any($1::uuid[]) and student_id = $2`,
              [ids, actor.id],
            )
          : Promise.resolve({ rows: [] }),
        db.query(
          `select ai.*, ms.title as "milestoneTitle", tp.state as "taskProposalState",
                  ot.id as "officialTaskId", ot.state as "officialTaskState",
                  cb.full_name as "createdByName"
           from projexa.meeting_action_items ai
           join projexa.profiles cb on cb.id = ai.created_by
           left join projexa.milestones ms on ms.id = ai.milestone_id
           left join projexa.task_proposals tp on tp.id = ai.task_proposal_id
           left join projexa.official_tasks ot on ot.id = tp.target_id
           where ai.meeting_id = any($1::uuid[])
           order by ai.created_at asc`,
          [ids],
        ),
        db.query(
          `select at.id, at.meeting_id as "meetingId", at.original_name as "originalName",
                  at.mime_type as "mimeType", at.size_bytes as "sizeBytes",
                  up.full_name as "uploadedByName", at.created_at::text as "createdAt"
           from projexa.meeting_attachments at
           join projexa.profiles up on up.id = at.uploaded_by
           where at.meeting_id = any($1::uuid[])
           order by at.created_at desc`,
          [ids],
        ),
        db.query(
          `select mv.id, mv.meeting_id as "meetingId", mv.student_id as "studentId",
                  mv.description, mv.submitted_at::text as "submittedAt",
                  p.full_name as "studentName"
           from projexa.meeting_verifications mv
           join projexa.profiles p on p.id = mv.student_id
           where mv.meeting_id = any($1::uuid[])
           order by mv.submitted_at asc`,
          [ids],
        ),
        db.query(
          `select mr.id, mr.meeting_id as "meetingId", mr.author_id as "authorId",
                  au.full_name as "authorName", mr.state, mr.revision,
                  mr.accomplished_task_ids as "accomplishedTaskIds",
                  mr.proposed_tasks as "proposedTasks",
                  mr.meeting_notes as "meetingNotes",
                  mr.mentor_feedback as "mentorFeedback",
                  rv.full_name as "reviewedByName",
                  mr.reviewed_at::text as "reviewedAt",
                  mr.approved_task_ids as "approvedTaskIds",
                  mr.updated_at::text as "updatedAt"
           from projexa.meeting_reports mr
           join projexa.profiles au on au.id = mr.author_id
           left join projexa.profiles rv on rv.id = mr.reviewed_by
           where mr.meeting_id = any($1::uuid[])`,
          [ids],
        ),
        db.query(
          `select mrv.id, mrv.report_id as "reportId", mr.meeting_id as "meetingId",
                  mrv.version, a.full_name as "actorName", mrv.action, mrv.feedback,
                  mrv.created_at::text as "createdAt"
           from projexa.meeting_report_versions mrv
           join projexa.meeting_reports mr on mr.id = mrv.report_id
           join projexa.profiles a on a.id = mrv.actor_id
           where mr.meeting_id = any($1::uuid[])
           order by mrv.version desc`,
          [ids],
        ),
      ]);

    // Collect assignee names for action items & report proposed tasks
    const assigneeIds = new Set();
    for (const ai of actionRes.rows) {
      for (const uid of Array.isArray(ai.assignee_ids) ? ai.assignee_ids : []) {
        assigneeIds.add(uid);
      }
    }
    for (const mr of reportRes.rows) {
      for (const pt of Array.isArray(mr.proposedTasks) ? mr.proposedTasks : []) {
        for (const uid of Array.isArray(pt.assigneeIds) ? pt.assigneeIds : []) {
          assigneeIds.add(uid);
        }
      }
    }
    const nameMap = new Map();
    for (const p of partRes.rows) nameMap.set(p.studentId, p.name);
    if (assigneeIds.size > 0) {
      const missingIds = [...assigneeIds].filter((id) => !nameMap.has(id));
      if (missingIds.length > 0) {
        const uRes = await db.query(`select id, full_name from projexa.profiles where id = any($1::uuid[])`, [missingIds]);
        for (const u of uRes.rows) nameMap.set(u.id, u.full_name);
      }
    }

    const attByKey = new Map();
    for (const a of attRes.rows) attByKey.set(`${a.meeting_id}:${a.studentId}`, a);

    const partsByM = new Map();
    for (const p of partRes.rows) {
      if (!partsByM.has(p.meeting_id)) partsByM.set(p.meeting_id, []);
      const a = attByKey.get(`${p.meeting_id}:${p.studentId}`);
      const hideOtherRemarks = actor.role === 'student' && p.studentId !== actor.id;
      partsByM.get(p.meeting_id).push({
        studentId: p.studentId,
        name: p.name,
        enrollment: p.enrollment ?? null,
        rollNumber: p.rollNumber ?? null,
        removedAt: p.removedAt,
        removedReason: p.removedReason,
        attendanceStatus: a ? a.status : 'unrecorded',
        remarks: hideOtherRemarks ? '' : (a?.remarks ?? ''),
        recordedAt: a?.recordedAt ?? null,
        recorderName: a?.recorderName ?? null,
        attendanceRevision: a?.revision ?? null,
      });
    }

    const groupBy = (rows, key) => {
      const map = new Map();
      for (const r of rows) {
        if (!map.has(r[key])) map.set(r[key], []);
        map.get(r[key]).push(r);
      }
      return map;
    };

    const corrByM = groupBy(corrRes.rows, 'meetingId');
    const histByM = groupBy(histRes.rows, 'meetingId');
    const schedHistByM = groupBy(schedHistRes.rows, 'meeting_id');
    const jVerByM = groupBy(jVerRes.rows, 'meeting_id');
    const attachByM = groupBy(attachRes.rows, 'meetingId');

    const journalByM = new Map();
    for (const j of journalRes.rows) {
      journalByM.set(j.meeting_id, {
        id: j.id,
        version: j.version,
        discussionSummary: j.discussion_summary,
        mentorFeedback: j.mentor_feedback,
        decisionsMade: j.decisions_made,
        nextMeetingSuggestion: j.next_meeting_suggestion,
        authorName: j.authorName,
        updatedAt: j.updated_at instanceof Date ? j.updated_at.toISOString() : String(j.updated_at),
        versions: (jVerByM.get(j.meeting_id) ?? []).map((v) => ({
          id: v.id,
          version: v.version,
          discussionSummary: v.discussion_summary,
          mentorFeedback: v.mentor_feedback,
          decisionsMade: v.decisions_made,
          nextMeetingSuggestion: v.next_meeting_suggestion,
          changeReason: v.change_reason,
          actorName: v.actorName,
          createdAt: v.created_at instanceof Date ? v.created_at.toISOString() : String(v.created_at),
        })),
      });
    }

    const noteByM = new Map(notesRes.rows.map((n) => [n.meeting_id, n.content]));

    const actionByM = new Map();
    for (const ai of actionRes.rows) {
      if (!actionByM.has(ai.meeting_id)) actionByM.set(ai.meeting_id, []);
      const aIds = Array.isArray(ai.assignee_ids) ? ai.assignee_ids : [];
      actionByM.get(ai.meeting_id).push({
        id: ai.id,
        meetingId: ai.meeting_id,
        title: ai.title,
        description: ai.description,
        assigneeIds: aIds,
        assigneeNames: aIds.map((id) => nameMap.get(id) ?? 'Team member'),
        dueOn: ai.due_on ? new Date(ai.due_on).toISOString().slice(0, 10) : null,
        milestoneId: ai.milestone_id,
        milestoneTitle: ai.milestoneTitle ?? null,
        taskProposalId: ai.task_proposal_id,
        taskProposalState: ai.taskProposalState ?? null,
        officialTaskId: ai.officialTaskId ?? null,
        officialTaskState: ai.officialTaskState ?? null,
        createdByName: ai.createdByName,
        createdAt: ai.created_at instanceof Date ? ai.created_at.toISOString() : String(ai.created_at),
      });
    }

    const nowMs = Date.now();
    return meetingRows.map((m) => {
      const participants = partsByM.get(m.id) ?? [];
      const activeParticipants = participants.filter((p) => !p.removedAt);
      const presentCount = activeParticipants.filter((p) => p.attendanceStatus === 'present').length;
      const absentCount = activeParticipants.filter((p) => p.attendanceStatus === 'absent').length;
      const unrecordedCount = activeParticipants.filter((p) => p.attendanceStatus === 'unrecorded').length;
      const ist = formatIstParts(m.starts_at);
      const startsMs = new Date(m.starts_at).getTime();
      const endsMs = new Date(m.ends_at).getTime();
      const durationMinutes = Math.round((endsMs - startsMs) / 60_000);
      const upcoming = m.state === 'scheduled' && startsMs > nowMs;
      const pastDue = m.state === 'scheduled' && endsMs <= nowMs;
      const attendancePending = m.state !== 'cancelled' && startsMs <= nowMs && unrecordedCount > 0;

      const corrList = (corrByM.get(m.id) ?? []).filter(
        (c) => actor.role !== 'student' || c.studentId === actor.id,
      );

      const completionDescription = m.completion_description ?? null;
      const hasCompletionDesc = Boolean(completionDescription && completionDescription.trim());
      const rawVerifs = verifRes.rows.filter((v) => v.meetingId === m.id);
      const verifStudentSet = new Set(rawVerifs.map((v) => v.studentId));
      const presentParticipants = activeParticipants.filter((p) => p.attendanceStatus === 'present');
      const submittedPresentCount = presentParticipants.filter((p) => verifStudentSet.has(p.studentId)).length;
      const presentTotal = presentParticipants.length;

      let verificationStatus = 'confirmed';
      if (m.state === 'cancelled') {
        verificationStatus = 'cancelled';
      } else if (m.state === 'scheduled') {
        verificationStatus = 'confirmed';
      } else if (m.state === 'completed') {
        if (!hasCompletionDesc) {
          verificationStatus = 'legacy';
        } else {
          verificationStatus = submittedPresentCount >= presentTotal ? 'verified' : 'awaiting_verification';
        }
      }

      const myParticipant = activeParticipants.find((p) => p.studentId === actor.id);
      const mySummarySubmitted = actor.role === 'student' && verifStudentSet.has(actor.id);
      const canSubmitSummary =
        actor.role === 'student' &&
        m.state === 'completed' &&
        !m.outcome &&
        hasCompletionDesc &&
        myParticipant?.attendanceStatus === 'present' &&
        !mySummarySubmitted;

      const attStatusByStudent = new Map(participants.map((p) => [p.studentId, p.attendanceStatus]));
      const canViewAllSummaries = actor.role === 'mentor' || actor.role === 'admin' || mySummarySubmitted;
      const studentSummaries = canViewAllSummaries
        ? rawVerifs.map((v) => {
            const st = attStatusByStudent.get(v.studentId);
            return {
              id: v.id,
              studentId: v.studentId,
              studentName: v.studentName,
              role: 'student',
              description: v.description,
              submittedAt: v.submittedAt,
              attendanceStatus: st === 'present' || st === 'absent' ? st : null,
            };
          })
        : [];
      const pendingSummaryStudentNames = canViewAllSummaries
        ? presentParticipants.filter((p) => !verifStudentSet.has(p.studentId)).map((p) => p.name)
        : [];

      const reportVersByM = groupBy(reportVerRes.rows, 'meetingId');
      const reportByM = new Map();
      for (const mr of reportRes.rows) {
        const proposedTasks = (Array.isArray(mr.proposedTasks) ? mr.proposedTasks : []).map((pt) => {
          const aIds = Array.isArray(pt.assigneeIds) ? pt.assigneeIds : [];
          return {
            clientKey: pt.clientKey,
            title: pt.title,
            description: pt.description ?? '',
            assigneeIds: aIds,
            assigneeNames: aIds.map((id) => nameMap.get(id) ?? 'Team member'),
            points: pt.points ?? null,
          };
        });
        reportByM.set(mr.meetingId, {
          id: mr.id,
          meetingId: mr.meetingId,
          authorId: mr.authorId,
          authorName: mr.authorName,
          state: mr.state,
          revision: mr.revision,
          accomplishedTaskIds: Array.isArray(mr.accomplishedTaskIds) ? mr.accomplishedTaskIds : [],
          proposedTasks,
          meetingNotes: mr.meetingNotes ?? '',
          mentorFeedback: mr.mentorFeedback ?? null,
          reviewedByName: mr.reviewedByName ?? null,
          reviewedAt: mr.reviewedAt ?? null,
          approvedTaskIds: Array.isArray(mr.approvedTaskIds) ? mr.approvedTaskIds : [],
          versions: reportVersByM.get(mr.meetingId) ?? [],
          updatedAt: mr.updatedAt,
        });
      }

      const report = reportByM.get(m.id) ?? null;
      const isLeaderPresent = Boolean(
        m.teamLeaderId &&
          activeParticipants.some((p) => p.studentId === m.teamLeaderId && p.attendanceStatus !== 'absent'),
      );
      const canEditReport = Boolean(
        actor.role === 'student' &&
          m.state === 'completed' &&
          m.outcome === 'held' &&
          report?.state !== 'approved' &&
          ((m.authorized_reporter_id && actor.id === m.authorized_reporter_id) ||
            (m.teamLeaderId && actor.id === m.teamLeaderId && isLeaderPresent)),
      );

      return {
        id: m.id,
        sessionId: m.session_id,
        teamId: m.team_id,
        teamName: m.teamName,
        projectId: m.project_id,
        projectTitle: m.projectTitle ?? null,
        milestoneId: m.milestone_id,
        milestoneTitle: m.milestoneTitle ?? null,
        milestoneProgressPercent: m.milestoneProgressPercent ?? null,
        requestId: m.request_id,
        origin: m.origin,
        organizerName: m.organizerName,
        mentorId: m.mentorId,
        mentorName: m.mentorName,
        title: m.title,
        agenda: m.agenda,
        instructions: m.instructions,
        mode: m.mode,
        venue: m.state === 'cancelled' && m.mode === 'online' ? '' : m.venue,
        startsAt: new Date(m.starts_at).toISOString(),
        endsAt: new Date(m.ends_at).toISOString(),
        dateIst: ist.dateIst,
        startTimeIst: ist.startTimeIst,
        durationMinutes,
        state: m.state,
        upcoming,
        pastDue,
        attendancePending,
        cancellationReason: m.cancellation_reason,
        cancelledByName: m.cancelledByName ?? null,
        cancelledAt: m.cancelledAt ?? null,
        completedByName: m.completedByName ?? null,
        completedAt: m.completedAt ?? null,
        attendanceFinalizedAt: m.attendanceFinalizedAt ?? null,
        completionDescription: canViewAllSummaries ? completionDescription : null,
        verificationStatus,
        verificationProgress: {
          submitted: submittedPresentCount,
          total: presentTotal,
        },
        mySummarySubmitted,
        canSubmitSummary,
        studentSummaries,
        pendingSummaryStudentNames,
        outcome: m.outcome ?? null,
        authorizedReporterId: m.authorized_reporter_id ?? null,
        authorizedReporterName: m.authorizedReporterName ?? null,
        nextMeetingId: m.next_meeting_id ?? null,
        canEditReport,
        report,
        revision: m.revision,
        participants,
        presentCount,
        absentCount,
        unrecordedCount,
        journal: journalByM.get(m.id) ?? null,
        myNote: actor.role === 'student' ? (noteByM.get(m.id) ?? '') : null,
        actionItems: actionByM.get(m.id) ?? [],
        attachments: attachByM.get(m.id) ?? [],
        correctionRequests: corrList,
        attendanceHistory: histByM.get(m.id) ?? [],
        scheduleHistory: schedHistByM.get(m.id) ?? [],
      };
    });
  }

  return {
    async getWorkspace(actor, query = {}) {
      await syncUpcomingReminders(actor);

      const institutionDate = (
        await pool.query(`select projexa.institution_date()::text as d`)
      ).rows[0].d;

      const teamFilter = query.teamId ? uuidParam(query.teamId, 'Team ID') : null;

      let teamsQuery;
      let teamsParams;
      if (actor.role === 'mentor') {
        teamsQuery = `
          select t.id, t.name, t.leader_id as "leaderId", t.mentor_id as "mentorId", mn.full_name as "mentorName",
                 t.session_id as "sessionId", s.label as "sessionLabel",
                 p.id as "projectId", coalesce(pv.proposal->>'title', p.title) as "projectTitle",
                 (p.approved_version_id is not null) as "projectApproved"
          from projexa.teams t
          join projexa.academic_sessions s on s.id = t.session_id
          join projexa.profiles mn on mn.id = t.mentor_id
          left join projexa.projects p on p.team_id = t.id
          left join projexa.project_versions pv on pv.id = p.approved_version_id
          where t.mentor_id = $1
          order by t.name asc`;
        teamsParams = [actor.id];
      } else if (actor.role === 'student') {
        teamsQuery = `
          select distinct t.id, t.name, t.leader_id as "leaderId", t.mentor_id as "mentorId", mn.full_name as "mentorName",
                 t.session_id as "sessionId", s.label as "sessionLabel",
                 p.id as "projectId", coalesce(pv.proposal->>'title', p.title) as "projectTitle",
                 (p.approved_version_id is not null) as "projectApproved"
          from projexa.teams t
          join projexa.academic_sessions s on s.id = t.session_id
          join projexa.profiles mn on mn.id = t.mentor_id
          left join projexa.projects p on p.team_id = t.id
          left join projexa.project_versions pv on pv.id = p.approved_version_id
          where exists(select 1 from projexa.team_memberships tm where tm.team_id = t.id and tm.student_id = $1 and tm.ended_at is null)
             or exists(select 1 from projexa.meeting_participants mp join projexa.meetings m on m.id = mp.meeting_id where m.team_id = t.id and mp.student_id = $1)
          order by t.name asc`;
        teamsParams = [actor.id];
      } else {
        throw forbidden('Use /api/v1/admin/meetings for administrator monitoring.');
      }

      const teamRows = (await pool.query(teamsQuery, teamsParams)).rows;
      const teamIds = teamRows.map((t) => t.id);

      const [membersRes, msRes, meetingsRes, reqRes, reqRevRes, projTasksRes] = teamIds.length
        ? await Promise.all([
            pool.query(
              `select tm.team_id, u.id, u.full_name as name, sa.enrollment, sa.roll_number as "rollNumber"
               from projexa.team_memberships tm
               join projexa.profiles u on u.id = tm.student_id
               left join projexa.student_academics sa on sa.profile_id = u.id
               where tm.team_id = any($1::uuid[]) and tm.ended_at is null and u.status = 'active'
               order by u.full_name asc`,
              [teamIds],
            ),
            pool.query(
              `select ms.id, ms.title, ms.project_id as "projectId",
                      coalesce((select sum(ot.points)::int from projexa.milestone_tasks mt join projexa.official_tasks ot on ot.id = mt.task_id where mt.milestone_id = ms.id and ot.state <> 'cancelled'), 0) as total_pts,
                      coalesce((select sum(ot.points)::int from projexa.milestone_tasks mt join projexa.official_tasks ot on ot.id = mt.task_id where mt.milestone_id = ms.id and ot.state = 'completed'), 0) as cert_pts
               from projexa.milestones ms
               join projexa.projects p on p.id = ms.project_id
               where p.team_id = any($1::uuid[])
               order by ms.position asc`,
              [teamIds],
            ),
            pool.query(
              `select m.*,
                      m.cancelled_at::text as "cancelledAt",
                      m.completed_at::text as "completedAt",
                      m.attendance_finalized_at::text as "attendanceFinalizedAt",
                      t.name as "teamName", t.leader_id as "teamLeaderId", t.mentor_id as "mentorId", mn.full_name as "mentorName",
                      org.full_name as "organizerName",
                      cb.full_name as "cancelledByName",
                      cmp.full_name as "completedByName",
                      auth_rep.full_name as "authorizedReporterName",
                      coalesce(pv.proposal->>'title', p.title) as "projectTitle",
                      ms.title as "milestoneTitle",
                      (select case when sum(ot.points) > 0 then round((sum(case when ot.state = 'completed' then ot.points else 0 end)::numeric / sum(ot.points)) * 100)::int else null end
                       from projexa.milestone_tasks mt join projexa.official_tasks ot on ot.id = mt.task_id where mt.milestone_id = ms.id and ot.state <> 'cancelled') as "milestoneProgressPercent"
               from projexa.meetings m
               join projexa.teams t on t.id = m.team_id
               join projexa.profiles mn on mn.id = t.mentor_id
               join projexa.profiles org on org.id = m.organizer_id
               left join projexa.profiles cb on cb.id = m.cancelled_by
               left join projexa.profiles cmp on cmp.id = m.completed_by
               left join projexa.profiles auth_rep on auth_rep.id = m.authorized_reporter_id
               left join projexa.projects p on p.id = m.project_id
               left join projexa.project_versions pv on pv.id = p.approved_version_id
               left join projexa.milestones ms on ms.id = m.milestone_id
               where m.team_id = any($1::uuid[])
                 and ($2::uuid is null or m.team_id = $2)
                 ${
                   actor.role === 'student'
                     ? `and exists(
                          select 1 from projexa.meeting_participants mp
                          where mp.meeting_id = m.id and mp.student_id = $3
                            and (mp.removed_at is null or m.state = 'completed')
                        )`
                     : ''
                 }
               order by m.starts_at desc`,
              actor.role === 'student' ? [teamIds, teamFilter, actor.id] : [teamIds, teamFilter],
            ),
            pool.query(
              `select r.*, r.meeting_date::text as "meetingDate",
                      r.reviewed_at::text as "reviewedAt",
                      r.created_at::text as "createdAt",
                      r.updated_at::text as "updatedAt",
                      t.name as "teamName",
                      coalesce(pv.proposal->>'title', p.title) as "projectTitle",
                      ms.title as "milestoneTitle",
                      req.full_name as "requestedByName",
                      rev.full_name as "reviewedByName"
               from projexa.meeting_requests r
               join projexa.teams t on t.id = r.team_id
               join projexa.profiles req on req.id = r.requested_by
               left join projexa.profiles rev on rev.id = r.reviewed_by
               left join projexa.projects p on p.id = r.project_id
               left join projexa.project_versions pv on pv.id = p.approved_version_id
               left join projexa.milestones ms on ms.id = r.milestone_id
               where r.team_id = any($1::uuid[])
                 and ($2::uuid is null or r.team_id = $2)
                 ${actor.role === 'student' ? `and r.requested_by = $3` : ''}
               order by r.created_at desc`,
              actor.role === 'student' ? [teamIds, teamFilter, actor.id] : [teamIds, teamFilter],
            ),
            pool.query(
              `select rv.*, rv.created_at::text as "createdAt", a.full_name as "actorName"
               from projexa.meeting_request_revisions rv
               join projexa.meeting_requests r on r.id = rv.request_id
               join projexa.profiles a on a.id = rv.actor_id
               where r.team_id = any($1::uuid[])
               order by rv.revision desc`,
              [teamIds],
            ),
            pool.query(
              `select ot.id, ot.project_id as "projectId", ot.title, ot.state, ot.points,
                      ot.due_on::text as "dueOn", ot.task_owners as "taskOwners"
               from projexa.official_tasks ot
               join projexa.projects p on p.id = ot.project_id
               where p.team_id = any($1::uuid[]) and ot.state <> 'cancelled'
               order by ot.due_on asc nulls last, ot.created_at asc`,
              [teamIds],
            ),
          ])
        : [{ rows: [] }, { rows: [] }, { rows: [] }, { rows: [] }, { rows: [] }, { rows: [] }];

      const membersByTeam = new Map();
      for (const m of membersRes.rows) {
        if (!membersByTeam.has(m.team_id)) membersByTeam.set(m.team_id, []);
        membersByTeam.get(m.team_id).push({
          id: m.id,
          name: m.name,
          enrollment: m.enrollment ?? null,
          rollNumber: m.rollNumber ?? null,
        });
      }

      const msByProj = new Map();
      for (const ms of msRes.rows) {
        if (!msByProj.has(ms.projectId)) msByProj.set(ms.projectId, []);
        msByProj.get(ms.projectId).push({
          id: ms.id,
          title: ms.title,
          projectId: ms.projectId,
          progressPercent: ms.total_pts > 0 ? Math.round((ms.cert_pts / ms.total_pts) * 100) : null,
        });
      }

      const tasksByProj = new Map();
      for (const pt of projTasksRes.rows) {
        if (!tasksByProj.has(pt.projectId)) tasksByProj.set(pt.projectId, []);
        const owners = Array.isArray(pt.taskOwners) ? pt.taskOwners : [];
        tasksByProj.get(pt.projectId).push({
          id: pt.id,
          title: pt.title,
          state: pt.state,
          points: Number(pt.points),
          dueOn: pt.dueOn ?? null,
          assigneeNames: owners.map((o) => o.name).filter(Boolean),
        });
      }

      const teams = teamRows.map((t) => ({
        ...t,
        members: membersByTeam.get(t.id) ?? [],
        milestones: t.projectId ? (msByProj.get(t.projectId) ?? []) : [],
        projectTasks: t.projectId ? (tasksByProj.get(t.projectId) ?? []) : [],
      }));

      const meetings = await hydrateMeetings(pool, actor, meetingsRes.rows);

      const revByReq = new Map();
      for (const rv of reqRevRes.rows) {
        if (!revByReq.has(rv.request_id)) revByReq.set(rv.request_id, []);
        revByReq.get(rv.request_id).push({
          id: rv.id,
          revision: rv.revision,
          body: rv.body,
          actorName: rv.actorName,
          decision: rv.decision,
          reason: rv.reason,
          isMentorModified: rv.is_mentor_modified,
          createdAt: rv.createdAt,
        });
      }

      const requests = reqRes.rows.map((r) => ({
        id: r.id,
        teamId: r.team_id,
        teamName: r.teamName,
        projectId: r.project_id,
        projectTitle: r.projectTitle ?? null,
        milestoneId: r.milestone_id,
        milestoneTitle: r.milestoneTitle ?? null,
        requestedBy: r.requested_by,
        requestedByName: r.requestedByName,
        scope: r.scope,
        state: r.state,
        revision: r.revision,
        title: r.title,
        agenda: r.agenda,
        meetingDate: r.meetingDate,
        startTime: r.start_time,
        durationMinutes: r.duration_minutes,
        mode: r.mode,
        venue: r.venue,
        instructions: r.instructions,
        participantIds: Array.isArray(r.participant_ids) ? r.participant_ids : [],
        feedback: r.feedback,
        reviewedByName: r.reviewedByName ?? null,
        reviewedAt: r.reviewedAt ?? null,
        officialMeetingId: r.official_meeting_id,
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
        revisions: revByReq.get(r.id) ?? [],
      }));

      // Attendance summaries using completed eligible records only
      let personalPresent = 0;
      let personalAbsent = 0;
      let personalUnrecorded = 0;
      let teamPresent = 0;
      let teamAbsent = 0;
      let teamUnrecorded = 0;
      const breakdownMap = new Map();
      const pendingCorrectionRequests = [];

      for (const m of meetings) {
        for (const c of m.correctionRequests) {
          if (c.state === 'pending') pendingCorrectionRequests.push(c);
        }
        if (m.state === 'cancelled') continue;
        for (const p of m.participants) {
          if (p.removedAt) continue;
          if (m.state === 'completed') {
            if (p.attendanceStatus === 'present') teamPresent += 1;
            else if (p.attendanceStatus === 'absent') teamAbsent += 1;
            else teamUnrecorded += 1;
          }
          if (actor.role === 'student' && p.studentId === actor.id && m.state === 'completed') {
            if (p.attendanceStatus === 'present') personalPresent += 1;
            else if (p.attendanceStatus === 'absent') personalAbsent += 1;
            else personalUnrecorded += 1;
          }
          if (actor.role === 'mentor') {
            const bKey = `${m.teamId}:${p.studentId}`;
            if (!breakdownMap.has(bKey)) {
              breakdownMap.set(bKey, {
                studentId: p.studentId,
                studentName: p.name,
                teamId: m.teamId,
                teamName: m.teamName,
                present: 0,
                absent: 0,
                eligible: 0,
                unrecorded: 0,
                percent: null,
              });
            }
            if (m.state === 'completed') {
              const b = breakdownMap.get(bKey);
              if (p.attendanceStatus === 'present') {
                b.present += 1;
                b.eligible += 1;
              } else if (p.attendanceStatus === 'absent') {
                b.absent += 1;
                b.eligible += 1;
              } else {
                b.unrecorded += 1;
              }
              b.percent = calcPercent(b.present, b.eligible);
            }
          }
        }
      }

      const personalEligible = personalPresent + personalAbsent;
      const teamEligible = teamPresent + teamAbsent;

      return {
        role: actor.role,
        actor: actor.id,
        institutionDate,
        teams,
        meetings,
        requests,
        personalAttendance:
          actor.role === 'student'
            ? {
                present: personalPresent,
                absent: personalAbsent,
                eligible: personalEligible,
                unrecorded: personalUnrecorded,
                percent: calcPercent(personalPresent, personalEligible),
              }
            : null,
        teamAttendanceSummary: {
          present: teamPresent,
          absent: teamAbsent,
          eligible: teamEligible,
          unrecorded: teamUnrecorded,
          percent: calcPercent(teamPresent, teamEligible),
        },
        studentAttendanceBreakdown: [...breakdownMap.values()],
        pendingCorrectionRequests,
      };
    },

    async executeAction(actor, input = {}) {
      if (actor.role === 'admin') {
        throw forbidden('Administrators have read-only monitoring access for meetings and attendance.');
      }

      let teamIdForSnapshot = null;
      const result = await withTx(async (db) => {
        const action = input?.action;
        if (!action || typeof action !== 'string') {
          throw invalid('Specify a meeting action.');
        }

        const requireMentor = (msg = 'Only the assigned mentor can perform this action.') => {
          if (actor.role !== 'mentor') throw forbidden(msg);
        };
        const requireStudent = (msg = 'Only active students can perform this action.') => {
          if (actor.role !== 'student') throw forbidden(msg);
        };

        // 1. Mentor direct meeting creation
        if (action === 'createMeeting') {
          requireMentor('Only the assigned mentor can directly schedule meetings.');
          const ctx = await loadTeamContext(db, actor, input.teamId, { forWrite: true, lock: true });
          const body = meetingScheduleBody(input.body ?? input);
          const { projectId } = await validateProjectAndMilestone(db, ctx, body.projectId, null);

          const activeMembers = await getActiveMemberIds(db, ctx.id);
          const activeSet = new Set(activeMembers);
          const participantIds = body.participantIds.length ? body.participantIds : activeMembers;
          if (!participantIds.length) {
            throw invalid('Select at least one active team member for the meeting.');
          }
          if (participantIds.some((id) => !activeSet.has(id))) {
            throw invalid('All meeting participants must be active members of this team.');
          }

          await checkScheduleConflicts(db, {
            mentorId: ctx.mentor_id,
            studentIds: participantIds,
            startsAt: body.startsAt,
            endsAt: body.endsAt,
          });

          const ins = await db.query(
            `insert into projexa.meetings(
               session_id, team_id, project_id, milestone_id, origin, organizer_id,
               title, agenda, instructions, mode, venue, starts_at, ends_at, state
             )
             values($1, $2, $3, $4, 'mentor_created', $5, $6, $7, $8, $9, $10, $11::timestamptz, $12::timestamptz, 'scheduled')
             returning id`,
            [
              ctx.session_id,
              ctx.id,
              projectId,
              null,
              actor.id,
              body.title,
              body.agenda,
              body.instructions,
              body.mode,
              body.venue,
              body.startsAt.toISOString(),
              body.endsAt.toISOString(),
            ],
          );
          const meetingId = ins.rows[0].id;

          for (const sid of participantIds) {
            await db.query(
              `insert into projexa.meeting_participants(meeting_id, student_id, added_by)
               values($1, $2, $3)`,
              [meetingId, sid, actor.id],
            );
          }

          await db.query(
            `insert into projexa.meeting_schedule_history(meeting_id, actor_id, change_type, after_value, reason)
             values($1, $2, 'created', $3::jsonb, 'Direct mentor scheduling')`,
            [
              meetingId,
              actor.id,
              JSON.stringify({
                startsAt: body.startsAt.toISOString(),
                endsAt: body.endsAt.toISOString(),
                mode: body.mode,
                participantIds,
              }),
            ],
          );

          await recordMeetingEvent(db, actor, ctx, {
            meetingId,
            kind: 'MEETING_SCHEDULED',
            summary: `Meeting scheduled · ${body.title} (${body.meetingDate} ${body.startTime} IST)`,
          });
          await recordAuditEvent(db, {
            actorId: actor.id,
            actorRole: actor.role,
            teamId: ctx.id,
            action: 'MEETING_CREATED',
            reason: `Scheduled ${body.mode} meeting "${body.title}" on ${body.meetingDate} ${body.startTime} IST.`,
            metadata: { meetingId, teamId: ctx.id, mode: body.mode, participantCount: participantIds.length },
          });
          await notifyMeetingUsers(db, participantIds, {
            eventType: 'MEETING_SCHEDULED',
            title: 'New meeting scheduled',
            message: `${actor.fullName} scheduled "${body.title}" on ${body.meetingDate} at ${body.startTime} IST (${body.mode}).`,
            meetingId,
            dedupKey: `mtg-new:${meetingId}`,
          });

          if (input.previousMeetingId) {
            const prevId = uuidParam(input.previousMeetingId, 'Previous meeting ID');
            await db.query(
              `update projexa.meetings set next_meeting_id = $2, updated_at = now() where id = $1 and team_id = $3`,
              [prevId, meetingId, ctx.id],
            );
            const targetProjectId =
              projectId ??
              (await db.query(`select id from projexa.projects where team_id = $1`, [ctx.id])).rows[0]?.id ??
              null;
            if (targetProjectId) {
              await db.query(
                `update projexa.official_tasks
                 set due_on = $2::date, updated_at = now()
                 where project_id = $1
                   and state in ('todo', 'in_progress', 'in_review')
                   and (due_on is null or source_meeting_id = $3)`,
                [targetProjectId, body.meetingDate, prevId],
              );
            }
          }

          return { id: meetingId };
        }

        // 2. Student meeting request creation / resubmission / cancel
        if (action === 'createRequest') {
          requireStudent('Only active students can submit meeting requests.');
          const ctx = await loadTeamContext(db, actor, input.teamId, { forWrite: true, lock: true });
          const body = studentMeetingRequestBody(input.body ?? input);
          const { projectId } = await validateProjectAndMilestone(db, ctx, body.projectId, null);

          // Prevent accidental duplicate pending submissions with the same reason
          const dupCheck = await db.query(
            `select id from projexa.meeting_requests
             where team_id = $1 and requested_by = $2 and state = 'pending' and lower(btrim(reason)) = lower(btrim($3))
             limit 1`,
            [ctx.id, actor.id, body.reason],
          );
          if (dupCheck.rows.length > 0) {
            throw conflict('You already have a pending meeting request with this reason.');
          }

          const activeMembers = await getActiveMemberIds(db, ctx.id);
          const participantIds = body.scope === 'individual' ? [actor.id] : activeMembers;

          const ins = await db.query(
            `insert into projexa.meeting_requests(
               team_id, project_id, milestone_id, requested_by, scope, state,
               title, agenda, reason, meeting_date, start_time, duration_minutes, mode, venue, instructions, participant_ids
             )
             values($1, $2, null, $3, $4, 'pending', $5, $6, $7, null, null, null, null, '', '', $8::jsonb)
             returning id, revision`,
            [
              ctx.id,
              projectId,
              actor.id,
              body.scope,
              body.title,
              body.agenda,
              body.reason,
              JSON.stringify(participantIds),
            ],
          );
          const reqRow = ins.rows[0];

          await db.query(
            `insert into projexa.meeting_request_revisions(request_id, revision, body, actor_id)
             values($1, 1, $2::jsonb, $3)`,
            [reqRow.id, JSON.stringify({ ...body, participantIds }), actor.id],
          );

          await recordAuditEvent(db, {
            actorId: actor.id,
            actorRole: actor.role,
            teamId: ctx.id,
            action: 'MEETING_REQUEST_SUBMITTED',
            reason: `Requested a meeting: "${body.reason}".`,
            metadata: { requestId: reqRow.id, teamId: ctx.id, scope: body.scope },
          });
          await notifyMeetingUsers(db, [ctx.mentor_id], {
            eventType: 'MEETING_REQUEST_SUBMITTED',
            title: 'New meeting request',
            message: `${actor.fullName} requested a meeting: "${body.reason}".`,
            meetingId: reqRow.id,
            hrefRoleMap: { [ctx.mentor_id]: `/mentor/meetings?request=${reqRow.id}` },
            priority: 'important',
            dedupKey: `mtg-req:${reqRow.id}:1`,
          });

          return reqRow;
        }

        if (action === 'resubmitRequest' || action === 'cancelRequest') {
          requireStudent();
          const reqId = uuidParam(input.id, 'Meeting Request ID');
          const rRes = await db.query(`select * from projexa.meeting_requests where id = $1 for update`, [reqId]);
          const reqRow = rRes.rows[0];
          if (!reqRow) throw notFound('Meeting request not found.');
          if (reqRow.requested_by !== actor.id) {
            throw forbidden('Only the requesting student can update or cancel this request.');
          }
          if (reqRow.revision !== input.revision) {
            throw conflict('Meeting request changed since you loaded it. Reload and retry.');
          }
          const ctx = await loadTeamContext(db, actor, reqRow.team_id, { forWrite: true });

          if (action === 'cancelRequest') {
            if (!['pending', 'corrections'].includes(reqRow.state)) {
              throw conflict('Only pending or correction-required requests can be cancelled.');
            }
            await db.query(
              `update projexa.meeting_requests set state = 'cancelled', revision = revision + 1, updated_at = now() where id = $1`,
              [reqRow.id],
            );
            return { id: reqRow.id, state: 'cancelled' };
          }

          if (reqRow.state !== 'corrections') {
            throw conflict('Only requests with corrections requested can be resubmitted.');
          }
          const body = studentMeetingRequestBody(input.body ?? input);
          const { projectId } = await validateProjectAndMilestone(db, ctx, body.projectId, null);
          const activeMembers = await getActiveMemberIds(db, ctx.id);
          const participantIds = body.scope === 'individual' ? [actor.id] : activeMembers;
          const nextRev = reqRow.revision + 1;

          await db.query(
            `update projexa.meeting_requests
             set project_id = $2, milestone_id = null, scope = $3, state = 'pending', revision = $4,
                 title = $5, agenda = $6, reason = $7, participant_ids = $8::jsonb, updated_at = now()
             where id = $1`,
            [
              reqRow.id,
              projectId,
              body.scope,
              nextRev,
              body.title,
              body.agenda,
              body.reason,
              JSON.stringify(participantIds),
            ],
          );
          await db.query(
            `insert into projexa.meeting_request_revisions(request_id, revision, body, actor_id)
             values($1, $2, $3::jsonb, $4)`,
            [reqRow.id, nextRev, JSON.stringify({ ...body, participantIds }), actor.id],
          );
          await notifyMeetingUsers(db, [ctx.mentor_id], {
            eventType: 'MEETING_REQUEST_SUBMITTED',
            title: 'Meeting request resubmitted',
            message: `${actor.fullName} updated and resubmitted "${body.title}".`,
            meetingId: reqRow.id,
            hrefRoleMap: { [ctx.mentor_id]: `/mentor/meetings?request=${reqRow.id}` },
            priority: 'important',
            dedupKey: `mtg-req:${reqRow.id}:${nextRev}`,
          });
          return { id: reqRow.id, revision: nextRev, state: 'pending' };
        }

        // 3. Mentor 4-action review on student meeting request
        if (action === 'reviewRequest') {
          requireMentor('Only the assigned mentor can review meeting requests.');
          const reqId = uuidParam(input.id, 'Meeting Request ID');
          const rRes = await db.query(`select * from projexa.meeting_requests where id = $1 for update`, [reqId]);
          const reqRow = rRes.rows[0];
          if (!reqRow) throw notFound('Meeting request not found.');
          if (reqRow.revision !== input.revision) {
            throw conflict('Meeting request changed since you loaded it. Reload and retry.');
          }
          if (reqRow.state !== 'pending') {
            throw conflict('This meeting request has already been reviewed.');
          }
          const ctx = await loadTeamContext(db, actor, reqRow.team_id, { forWrite: true, lock: true });
          const decision = input.decision;
          const reason = cleanText(input.reason, 1000);
          if (!['approve', 'modify_approve', 'corrections', 'rejected'].includes(decision)) {
            throw invalid('Choose a valid meeting request decision.');
          }
          if (['modify_approve', 'corrections', 'rejected'].includes(decision) && reason.length < 3) {
            throw invalid('Provide a meaningful reason or feedback (minimum 3 characters).');
          }

          if (decision === 'corrections' || decision === 'rejected') {
            const nextRev = reqRow.revision + 1;
            await db.query(
              `update projexa.meeting_requests
               set state = $2, feedback = $3, reviewed_by = $4, reviewed_at = now(), revision = $5, updated_at = now()
               where id = $1`,
              [reqRow.id, decision, reason, actor.id, nextRev],
            );
            await db.query(
              `insert into projexa.meeting_request_revisions(request_id, revision, body, actor_id, decision, reason)
               values($1, $2, $3::jsonb, $4, $5, $6)`,
              [reqRow.id, nextRev, JSON.stringify({ title: reqRow.title }), actor.id, decision, reason],
            );
            await recordAuditEvent(db, {
              actorId: actor.id,
              actorRole: actor.role,
              teamId: ctx.id,
              action: decision === 'corrections' ? 'MEETING_REQUEST_CORRECTIONS' : 'MEETING_REQUEST_REJECTED',
              reason,
              metadata: { requestId: reqRow.id, teamId: ctx.id },
            });
            await notifyMeetingUsers(db, [reqRow.requested_by], {
              eventType: decision === 'corrections' ? 'MEETING_REQUEST_CORRECTIONS' : 'MEETING_REQUEST_REJECTED',
              title: decision === 'corrections' ? 'Meeting request needs changes' : 'Meeting request denied',
              message: `${actor.fullName} ${decision === 'corrections' ? 'requested changes to' : 'denied'} "${reqRow.title}": ${reason}`,
              meetingId: reqRow.id,
              priority: 'important',
              dedupKey: `mtg-req-rev:${reqRow.id}:${nextRev}`,
            });
            return { id: reqRow.id, state: decision, revision: nextRev };
          }

          // Approve or Modify & Approve -> creates one confirmed official meeting using mentor-supplied schedule
          const isMod = decision === 'modify_approve';
          const fallbackDate = reqRow.meeting_date ? new Date(reqRow.meeting_date).toISOString().slice(0, 10) : null;
          const src = input.body && typeof input.body === 'object' ? input.body : {};
          const mergedInput = {
            title: src.title ?? reqRow.title,
            agenda: src.agenda ?? reqRow.reason ?? reqRow.agenda ?? '',
            instructions: src.instructions ?? reqRow.instructions ?? '',
            mode: src.mode ?? reqRow.mode,
            venue: src.venue ?? reqRow.venue,
            meetingDate: src.meetingDate ?? fallbackDate,
            startTime: src.startTime ?? reqRow.start_time,
            durationMinutes: src.durationMinutes ?? reqRow.duration_minutes,
            projectId: src.projectId !== undefined ? src.projectId : reqRow.project_id,
            milestoneId: null,
            participantIds: src.participantIds ?? reqRow.participant_ids,
          };

          const body = meetingScheduleBody(mergedInput);
          const { projectId } = await validateProjectAndMilestone(db, ctx, body.projectId, null);
          const activeMembers = await getActiveMemberIds(db, ctx.id);
          const activeSet = new Set(activeMembers);
          const participantIds = body.participantIds.length ? body.participantIds : [reqRow.requested_by];
          if (participantIds.some((id) => !activeSet.has(id))) {
            throw invalid('All participants must be active members of this team.');
          }

          await checkScheduleConflicts(db, {
            mentorId: ctx.mentor_id,
            studentIds: participantIds,
            startsAt: body.startsAt,
            endsAt: body.endsAt,
          });

          const mIns = await db.query(
            `insert into projexa.meetings(
               session_id, team_id, project_id, milestone_id, request_id, origin, organizer_id,
               title, agenda, instructions, mode, venue, starts_at, ends_at, state
             )
             values($1, $2, $3, $4, $5, 'student_requested', $6, $7, $8, $9, $10, $11, $12::timestamptz, $13::timestamptz, 'scheduled')
             returning id`,
            [
              ctx.session_id,
              ctx.id,
              projectId,
              null,
              reqRow.id,
              actor.id,
              body.title,
              body.agenda,
              body.instructions,
              body.mode,
              body.venue,
              body.startsAt.toISOString(),
              body.endsAt.toISOString(),
            ],
          );
          const meetingId = mIns.rows[0].id;

          for (const sid of participantIds) {
            await db.query(
              `insert into projexa.meeting_participants(meeting_id, student_id, added_by)
               values($1, $2, $3)`,
              [meetingId, sid, actor.id],
            );
          }

          const nextRev = reqRow.revision + 1;
          await db.query(
            `update projexa.meeting_requests
             set state = 'approved', feedback = $2, reviewed_by = $3, reviewed_at = now(),
                 official_meeting_id = $4, revision = $5, updated_at = now()
             where id = $1`,
            [reqRow.id, reason || null, actor.id, meetingId, nextRev],
          );
          await db.query(
            `insert into projexa.meeting_request_revisions(request_id, revision, body, actor_id, decision, reason, is_mentor_modified)
             values($1, $2, $3::jsonb, $4, $5, $6, $7)`,
            [reqRow.id, nextRev, JSON.stringify({ ...body, participantIds }), actor.id, decision, reason || null, isMod],
          );
          await db.query(
            `insert into projexa.meeting_schedule_history(meeting_id, actor_id, change_type, after_value, reason)
             values($1, $2, $3, $4::jsonb, $5)`,
            [
              meetingId,
              actor.id,
              isMod ? 'modified_approved' : 'approved',
              JSON.stringify({ startsAt: body.startsAt.toISOString(), endsAt: body.endsAt.toISOString(), mode: body.mode, participantIds }),
              reason || 'Approved student meeting request',
            ],
          );

          await recordMeetingEvent(db, actor, ctx, {
            meetingId,
            kind: isMod ? 'MEETING_MODIFIED_APPROVED' : 'MEETING_REQUEST_APPROVED',
            summary: `${isMod ? 'Modified & approved' : 'Approved'} meeting · ${body.title}`,
            reason: reason || null,
          });
          await recordAuditEvent(db, {
            actorId: actor.id,
            actorRole: actor.role,
            teamId: ctx.id,
            action: isMod ? 'MEETING_REQUEST_MODIFIED_APPROVED' : 'MEETING_REQUEST_APPROVED',
            reason: reason || `Approved meeting request "${body.title}".`,
            metadata: { requestId: reqRow.id, meetingId, teamId: ctx.id },
          });
          await notifyMeetingUsers(db, [...new Set([reqRow.requested_by, ...participantIds])], {
            eventType: isMod ? 'MEETING_MODIFIED_APPROVED' : 'MEETING_REQUEST_APPROVED',
            title: isMod ? 'Meeting request modified & approved' : 'Meeting request approved',
            message: `${actor.fullName} ${isMod ? 'modified and confirmed' : 'confirmed'} "${body.title}" for ${body.meetingDate} at ${body.startTime} IST (${body.mode}).`,
            meetingId,
            priority: 'important',
            dedupKey: `mtg-app:${meetingId}`,
          });

          return { id: reqRow.id, meetingId, state: 'approved' };
        }

        // Remaining actions operate on an existing official meeting
        const meetingId = uuidParam(input.id ?? input.meetingId, 'Meeting ID');
        const mRes = await db.query(`select * from projexa.meetings where id = $1 for update`, [meetingId]);
        const mtg = mRes.rows[0];
        if (!mtg) throw notFound('Official meeting not found.');

        const ctx = await loadTeamContext(db, actor, mtg.team_id, { forWrite: true, lock: true });

        if (action === 'rescheduleMeeting') {
          requireMentor('Only the assigned mentor can reschedule meetings.');
          if (mtg.revision !== input.revision) throw conflict('Meeting changed since you loaded it. Reload and retry.');
          if (mtg.state !== 'scheduled') throw conflict('Only scheduled meetings can be rescheduled.');
          const reason = cleanText(input.reason, 1000);
          if (reason.length < 3) throw invalid('Provide a concise reason for rescheduling (minimum 3 characters).');

          const body = meetingScheduleBody({
            title: input.body?.title ?? mtg.title,
            agenda: input.body?.agenda ?? mtg.agenda,
            instructions: input.body?.instructions ?? mtg.instructions,
            mode: input.body?.mode ?? mtg.mode,
            venue: input.body?.venue ?? mtg.venue,
            meetingDate: input.body?.meetingDate ?? formatIstParts(mtg.starts_at).dateIst,
            startTime: input.body?.startTime ?? formatIstParts(mtg.starts_at).startTimeIst,
            durationMinutes: input.body?.durationMinutes ?? Math.round((new Date(mtg.ends_at) - new Date(mtg.starts_at)) / 60_000),
            projectId: input.body?.projectId !== undefined ? input.body.projectId : mtg.project_id,
            milestoneId: input.body?.milestoneId !== undefined ? input.body.milestoneId : mtg.milestone_id,
            participantIds: input.body?.participantIds,
          });
          const { projectId } = await validateProjectAndMilestone(db, ctx, body.projectId, null);

          const curPartsRes = await db.query(
            `select student_id from projexa.meeting_participants where meeting_id = $1 and removed_at is null`,
            [mtg.id],
          );
          const curParticipants = curPartsRes.rows.map((r) => r.student_id);
          const nextParticipants = body.participantIds.length ? body.participantIds : curParticipants;
          const activeMembers = await getActiveMemberIds(db, ctx.id);
          const activeSet = new Set(activeMembers);
          if (nextParticipants.some((id) => !activeSet.has(id))) {
            throw invalid('All meeting participants must be active team members.');
          }

          await checkScheduleConflicts(db, {
            mentorId: ctx.mentor_id,
            studentIds: nextParticipants,
            startsAt: body.startsAt,
            endsAt: body.endsAt,
            excludeMeetingId: mtg.id,
          });

          const beforeSnap = {
            title: mtg.title,
            mode: mtg.mode,
            startsAt: new Date(mtg.starts_at).toISOString(),
            endsAt: new Date(mtg.ends_at).toISOString(),
            participantIds: curParticipants,
          };

          await db.query(
            `update projexa.meetings
             set title = $2, agenda = $3, instructions = $4, mode = $5, venue = $6,
                 starts_at = $7::timestamptz, ends_at = $8::timestamptz,
                 project_id = $9, milestone_id = $10, revision = revision + 1, updated_at = now()
             where id = $1`,
            [
              mtg.id,
              body.title,
              body.agenda,
              body.instructions,
              body.mode,
              body.venue,
              body.startsAt.toISOString(),
              body.endsAt.toISOString(),
              projectId,
              null,
            ],
          );

          const nextSet = new Set(nextParticipants);
          const curSet = new Set(curParticipants);
          for (const oldId of curParticipants) {
            if (!nextSet.has(oldId)) {
              await db.query(
                `update projexa.meeting_participants set removed_at = now(), removed_reason = $3 where meeting_id = $1 and student_id = $2`,
                [mtg.id, oldId, reason],
              );
            }
          }
          for (const newId of nextParticipants) {
            if (!curSet.has(newId)) {
              await db.query(
                `insert into projexa.meeting_participants(meeting_id, student_id, added_by)
                 values($1, $2, $3)
                 on conflict (meeting_id, student_id) do update set removed_at = null, removed_reason = null`,
                [mtg.id, newId, actor.id],
              );
            }
          }

          await db.query(
            `insert into projexa.meeting_schedule_history(meeting_id, actor_id, change_type, before_value, after_value, reason)
             values($1, $2, 'rescheduled', $3::jsonb, $4::jsonb, $5)`,
            [
              mtg.id,
              actor.id,
              JSON.stringify(beforeSnap),
              JSON.stringify({
                title: body.title,
                mode: body.mode,
                startsAt: body.startsAt.toISOString(),
                endsAt: body.endsAt.toISOString(),
                participantIds: nextParticipants,
              }),
              reason,
            ],
          );

          await recordMeetingEvent(db, actor, ctx, {
            meetingId: mtg.id,
            kind: 'MEETING_RESCHEDULED',
            summary: `Meeting rescheduled · ${body.title} (${body.meetingDate} ${body.startTime} IST)`,
            reason,
          });
          await recordAuditEvent(db, {
            actorId: actor.id,
            actorRole: actor.role,
            teamId: ctx.id,
            action: 'MEETING_RESCHEDULED',
            reason,
            metadata: { meetingId: mtg.id, teamId: ctx.id },
          });
          await notifyMeetingUsers(db, [...new Set([...curParticipants, ...nextParticipants])], {
            eventType: 'MEETING_RESCHEDULED',
            title: 'Meeting rescheduled',
            message: `${actor.fullName} rescheduled "${body.title}" to ${body.meetingDate} at ${body.startTime} IST. Reason: ${reason}`,
            meetingId: mtg.id,
            priority: 'important',
            dedupKey: `mtg-resched:${mtg.id}:${mtg.revision + 1}`,
          });

          return { id: mtg.id, revision: mtg.revision + 1 };
        }

        if (action === 'cancelMeeting') {
          requireMentor('Only the assigned mentor can cancel meetings.');
          if (mtg.revision !== input.revision) throw conflict('Meeting changed since you loaded it. Reload and retry.');
          if (mtg.state !== 'scheduled') throw conflict('Only scheduled meetings can be cancelled.');
          const reason = cleanText(input.reason, 1000);
          if (reason.length < 3) throw invalid('Provide a cancellation reason (minimum 3 characters).');

          await db.query(
            `update projexa.meetings
             set state = 'cancelled', cancellation_reason = $2, cancelled_by = $3, cancelled_at = now(),
                 revision = revision + 1, updated_at = now()
             where id = $1`,
            [mtg.id, reason, actor.id],
          );
          await db.query(
            `insert into projexa.meeting_schedule_history(meeting_id, actor_id, change_type, before_value, after_value, reason)
             values($1, $2, 'cancelled', $3::jsonb, $4::jsonb, $5)`,
            [mtg.id, actor.id, JSON.stringify({ state: 'scheduled' }), JSON.stringify({ state: 'cancelled' }), reason],
          );

          const pRes = await db.query(
            `select student_id from projexa.meeting_participants where meeting_id = $1 and removed_at is null`,
            [mtg.id],
          );
          const recipientIds = pRes.rows.map((r) => r.student_id);

          await recordMeetingEvent(db, actor, ctx, {
            meetingId: mtg.id,
            kind: 'MEETING_CANCELLED',
            summary: `Meeting cancelled · ${mtg.title}`,
            reason,
          });
          await recordAuditEvent(db, {
            actorId: actor.id,
            actorRole: actor.role,
            teamId: ctx.id,
            action: 'MEETING_CANCELLED',
            reason,
            metadata: { meetingId: mtg.id, teamId: ctx.id },
          });
          await notifyMeetingUsers(db, recipientIds, {
            eventType: 'MEETING_CANCELLED',
            title: 'Meeting cancelled',
            message: `${actor.fullName} cancelled "${mtg.title}". Reason: ${reason}`,
            meetingId: mtg.id,
            priority: 'important',
            dedupKey: `mtg-cancel:${mtg.id}`,
          });

          return { id: mtg.id, state: 'cancelled' };
        }

        if (action === 'completeMeeting') {
          requireMentor('Only the assigned mentor can complete a meeting.');
          if (mtg.state === 'cancelled') {
            throw conflict('A cancelled meeting cannot be completed.');
          }
          if (mtg.state === 'completed') {
            throw conflict('This meeting is already completed.');
          }
          const description = cleanText(input.description, 3000);
          if (description.length < 5) {
            throw invalid('Enter a short meeting description (minimum 5 characters).');
          }
          const entries = attendanceEntriesInput(input.entries);
          const rosterRes = await db.query(
            `select student_id from projexa.meeting_participants where meeting_id = $1 and removed_at is null`,
            [mtg.id],
          );
          const expectedIds = rosterRes.rows.map((r) => r.student_id);
          const expectedSet = new Set(expectedIds);
          if (entries.some((e) => !expectedSet.has(e.studentId))) {
            throw invalid('Attendance can only be marked for expected meeting participants.');
          }
          if (entries.length !== expectedIds.length) {
            throw invalid('Mark Present or Absent for every meeting participant before completing.');
          }

          const curAttRes = await db.query(
            `select student_id, status from projexa.meeting_attendance where meeting_id = $1`,
            [mtg.id],
          );
          const prevMap = new Map(curAttRes.rows.map((r) => [r.student_id, r.status]));

          for (const e of entries) {
            const prevStatus = prevMap.get(e.studentId) ?? null;
            await db.query(
              `insert into projexa.meeting_attendance(meeting_id, student_id, status, remarks, recorded_by)
               values($1, $2, $3, $4, $5)
               on conflict (meeting_id, student_id) do update
               set status = excluded.status, remarks = excluded.remarks, recorded_by = excluded.recorded_by,
                   recorded_at = now(), revision = projexa.meeting_attendance.revision + 1`,
              [mtg.id, e.studentId, e.status, e.remarks, actor.id],
            );
            if (prevStatus !== e.status) {
              await db.query(
                `insert into projexa.attendance_history(meeting_id, student_id, previous_status, new_status, actor_id, reason, remarks)
                 values($1, $2, $3, $4, $5, $6, $7)`,
                [
                  mtg.id,
                  e.studentId,
                  prevStatus,
                  e.status,
                  actor.id,
                  prevStatus ? 'Mentor attendance update' : 'Meeting completion attendance',
                  e.remarks,
                ],
              );
            }
          }

          await db.query(
            `update projexa.meetings
             set state = 'completed',
                 completed_by = coalesce(completed_by, $2),
                 completed_at = coalesce(completed_at, now()),
                 attendance_finalized_by = $2,
                 attendance_finalized_at = now(),
                 completion_description = $3,
                 revision = revision + 1,
                 updated_at = now()
             where id = $1`,
            [mtg.id, actor.id, description],
          );

          const presentIds = entries.filter((e) => e.status === 'present').map((e) => e.studentId);
          const absentIds = entries.filter((e) => e.status === 'absent').map((e) => e.studentId);

          await recordMeetingEvent(db, actor, ctx, {
            meetingId: mtg.id,
            kind: 'MEETING_COMPLETED',
            summary: `Meeting completed · ${mtg.title} (${presentIds.length}/${entries.length} present)`,
          });
          await recordAuditEvent(db, {
            actorId: actor.id,
            actorRole: actor.role,
            teamId: ctx.id,
            action: 'MEETING_COMPLETED_WITH_ATTENDANCE',
            reason: `Completed meeting "${mtg.title}" with attendance and description.`,
            metadata: {
              meetingId: mtg.id,
              teamId: ctx.id,
              presentCount: presentIds.length,
              absentCount: absentIds.length,
            },
          });

          if (presentIds.length > 0) {
            await notifyMeetingUsers(db, presentIds, {
              eventType: 'MEETING_VERIFICATION_REQUIRED',
              title: 'Submit meeting summary',
              message: `${actor.fullName} completed "${mtg.title}". Submit your individual meeting description to verify this meeting.`,
              meetingId: mtg.id,
              priority: 'important',
              dedupKey: `mtg-verif-req:${mtg.id}:${mtg.revision + 1}`,
            });
          }
          if (absentIds.length > 0) {
            await notifyMeetingUsers(db, absentIds, {
              eventType: 'ATTENDANCE_FINALIZED',
              title: 'Meeting completed (marked Absent)',
              message: `${actor.fullName} completed "${mtg.title}" and recorded your attendance as Absent.`,
              meetingId: mtg.id,
              dedupKey: `mtg-att-abs:${mtg.id}:${mtg.revision + 1}`,
            });
          }

          teamIdForSnapshot = ctx.id;
          return {
            id: mtg.id,
            state: 'completed',
            verificationStatus: presentIds.length === 0 ? 'verified' : 'awaiting_verification',
          };
        }

        if (action === 'submitMeetingSummary') {
          if (actor.role !== 'student') {
            throw forbidden('Only present students can submit an individual meeting summary.');
          }
          if (mtg.outcome === 'held') {
            throw conflict('Individual student summaries are not required for Held meetings; use the shared team meeting report.');
          }
          if (mtg.state !== 'completed' || !mtg.completion_description?.trim()) {
            throw conflict('Meeting summary verification is only open after the mentor completes the meeting.');
          }
          const partRes = await db.query(
            `select mp.student_id, ma.status
             from projexa.meeting_participants mp
             left join projexa.meeting_attendance ma
               on ma.meeting_id = mp.meeting_id and ma.student_id = mp.student_id
             where mp.meeting_id = $1 and mp.student_id = $2 and mp.removed_at is null`,
            [mtg.id, actor.id],
          );
          if (!partRes.rows[0] || partRes.rows[0].status !== 'present') {
            throw forbidden('Only students marked Present by the mentor can submit a meeting summary.');
          }

          const description = cleanText(input.description, 3000);
          if (description.length < 5) {
            throw invalid('Enter a meeting description (minimum 5 characters).');
          }

          const dupRes = await db.query(
            `select id from projexa.meeting_verifications where meeting_id = $1 and student_id = $2`,
            [mtg.id, actor.id],
          );
          if (dupRes.rows[0]) {
            throw conflict('You have already submitted your meeting summary.');
          }

          const insRes = await db.query(
            `insert into projexa.meeting_verifications(meeting_id, student_id, description)
             values($1, $2, $3)
             returning id, submitted_at::text as "submittedAt"`,
            [mtg.id, actor.id, description],
          );

          const countsRes = await db.query(
            `select
               count(*) filter (where ma.status = 'present')::int as "presentTotal",
               count(mv.id) filter (where ma.status = 'present')::int as "submittedPresent"
             from projexa.meeting_participants mp
             join projexa.meeting_attendance ma on ma.meeting_id = mp.meeting_id and ma.student_id = mp.student_id
             left join projexa.meeting_verifications mv on mv.meeting_id = mp.meeting_id and mv.student_id = mp.student_id
             where mp.meeting_id = $1 and mp.removed_at is null`,
            [mtg.id],
          );
          const { presentTotal, submittedPresent } = countsRes.rows[0];
          const verified = submittedPresent >= presentTotal;

          await recordMeetingEvent(db, actor, ctx, {
            meetingId: mtg.id,
            kind: 'MEETING_SUMMARY_SUBMITTED',
            summary: `${actor.fullName} submitted meeting summary (${submittedPresent}/${presentTotal})`,
          });
          await recordAuditEvent(db, {
            actorId: actor.id,
            actorRole: actor.role,
            teamId: ctx.id,
            action: 'MEETING_SUMMARY_SUBMITTED',
            reason: `Student submitted meeting summary for "${mtg.title}".`,
            metadata: { meetingId: mtg.id, verificationId: insRes.rows[0].id, submittedPresent, presentTotal, verified },
          });
          await notifyMeetingUsers(db, [ctx.mentor_id], {
            eventType: verified ? 'MEETING_VERIFIED' : 'MEETING_SUMMARY_SUBMITTED',
            title: verified ? 'Meeting verified' : 'Meeting summary submitted',
            message: verified
              ? `All ${presentTotal} present student(s) have submitted summaries for "${mtg.title}".`
              : `${actor.fullName} submitted their summary for "${mtg.title}" (${submittedPresent} of ${presentTotal}).`,
            meetingId: mtg.id,
            dedupKey: `mtg-sum:${mtg.id}:${actor.id}`,
          });

          return {
            id: insRes.rows[0].id,
            meetingId: mtg.id,
            verificationStatus: verified ? 'verified' : 'awaiting_verification',
            verificationProgress: { submitted: submittedPresent, total: presentTotal },
          };
        }

        if (action === 'markOutcome') {
          requireMentor('Only the assigned mentor can record the meeting outcome.');
          if (mtg.state === 'cancelled') throw conflict('A cancelled meeting cannot be updated.');
          if (mtg.state === 'completed') throw conflict('This meeting outcome has already been recorded.');

          const outcome = input.outcome;
          if (!['held', 'not_held'].includes(outcome)) {
            throw invalid('Outcome must be held or not_held.');
          }

          if (outcome === 'not_held') {
            const reason = cleanText(input.reason, 1000);
            if (reason.length < 3) throw invalid('Provide a reason (minimum 3 characters) when marking a meeting Not Held.');

            if (input.reschedule && typeof input.reschedule === 'object') {
              const body = meetingScheduleBody({
                ...input.reschedule,
                title: input.reschedule.title || mtg.title,
                agenda: input.reschedule.agenda ?? mtg.agenda,
                participantIds: input.reschedule.participantIds ?? [],
              });
              const activeMembers = await getActiveMemberIds(db, ctx.id);
              const partRes = await db.query(
                `select student_id from projexa.meeting_participants where meeting_id = $1 and removed_at is null`,
                [mtg.id],
              );
              const curIds = partRes.rows.map((r) => r.student_id).filter((id) => activeMembers.includes(id));
              await checkScheduleConflicts(db, {
                mentorId: ctx.mentor_id,
                studentIds: curIds,
                startsAt: body.startsAt,
                endsAt: body.endsAt,
                excludeMeetingId: mtg.id,
              });
              await db.query(
                `update projexa.meetings
                 set title = $2, mode = $3, venue = $4, starts_at = $5::timestamptz, ends_at = $6::timestamptz,
                     outcome = 'not_held', revision = revision + 1, updated_at = now()
                 where id = $1`,
                [mtg.id, body.title, body.mode, body.venue, body.startsAt.toISOString(), body.endsAt.toISOString()],
              );
              await db.query(
                `insert into projexa.meeting_schedule_history(meeting_id, actor_id, change_type, before_value, after_value, reason)
                 values($1, $2, 'not_held_rescheduled', $3::jsonb, $4::jsonb, $5)`,
                [
                  mtg.id,
                  actor.id,
                  JSON.stringify({ startsAt: mtg.starts_at, endsAt: mtg.ends_at }),
                  JSON.stringify({ startsAt: body.startsAt.toISOString(), endsAt: body.endsAt.toISOString() }),
                  reason,
                ],
              );
              await notifyMeetingUsers(db, curIds, {
                eventType: 'MEETING_RESCHEDULED',
                title: 'Meeting not held — rescheduled',
                message: `${actor.fullName} marked "${mtg.title}" not held and rescheduled it to ${body.meetingDate} at ${body.startTime} IST. Reason: ${reason}`,
                meetingId: mtg.id,
                priority: 'important',
                dedupKey: `mtg-not-held-resched:${mtg.id}:${mtg.revision + 1}`,
              });
              return { id: mtg.id, state: 'scheduled', outcome: 'not_held' };
            }

            await db.query(
              `update projexa.meetings
               set state = 'cancelled', outcome = 'not_held', cancellation_reason = $2,
                   cancelled_by = $3, cancelled_at = now(), revision = revision + 1, updated_at = now()
               where id = $1`,
              [mtg.id, reason, actor.id],
            );
            const pRes = await db.query(
              `select student_id from projexa.meeting_participants where meeting_id = $1 and removed_at is null`,
              [mtg.id],
            );
            await notifyMeetingUsers(
              db,
              pRes.rows.map((r) => r.student_id),
              {
                eventType: 'MEETING_NOT_HELD',
                title: 'Meeting marked Not Held',
                message: `${actor.fullName} marked "${mtg.title}" as Not Held. Reason: ${reason}`,
                meetingId: mtg.id,
                priority: 'important',
                dedupKey: `mtg-not-held:${mtg.id}`,
              },
            );
            return { id: mtg.id, state: 'cancelled', outcome: 'not_held' };
          }

          // outcome === 'held'
          const entries = attendanceEntriesInput(input.entries);
          const rosterRes = await db.query(
            `select student_id from projexa.meeting_participants where meeting_id = $1 and removed_at is null`,
            [mtg.id],
          );
          const expectedIds = rosterRes.rows.map((r) => r.student_id);
          const expectedSet = new Set(expectedIds);
          if (entries.some((e) => !expectedSet.has(e.studentId)) || entries.length !== expectedIds.length) {
            throw invalid('Mark Present or Absent for every meeting participant.');
          }
          const presentIds = entries.filter((e) => e.status === 'present').map((e) => e.studentId);
          const absentIds = entries.filter((e) => e.status === 'absent').map((e) => e.studentId);

          let authorizedReporterId = input.authorizedReporterId ? uuidParam(input.authorizedReporterId, 'Authorized reporter') : null;
          if (authorizedReporterId && !presentIds.includes(authorizedReporterId)) {
            throw invalid('Authorized meeting reporter must be marked Present.');
          }
          const leaderPresent = ctx.leader_id ? presentIds.includes(ctx.leader_id) : false;
          if (!authorizedReporterId && leaderPresent) {
            authorizedReporterId = ctx.leader_id;
          }

          const curAttRes = await db.query(
            `select student_id, status from projexa.meeting_attendance where meeting_id = $1`,
            [mtg.id],
          );
          const prevMap = new Map(curAttRes.rows.map((r) => [r.student_id, r.status]));
          for (const e of entries) {
            const prevStatus = prevMap.get(e.studentId) ?? null;
            await db.query(
              `insert into projexa.meeting_attendance(meeting_id, student_id, status, remarks, recorded_by)
               values($1, $2, $3, $4, $5)
               on conflict (meeting_id, student_id) do update
               set status = excluded.status, remarks = excluded.remarks, recorded_by = excluded.recorded_by,
                   recorded_at = now(), revision = projexa.meeting_attendance.revision + 1`,
              [mtg.id, e.studentId, e.status, e.remarks, actor.id],
            );
            if (prevStatus !== e.status) {
              await db.query(
                `insert into projexa.attendance_history(meeting_id, student_id, previous_status, new_status, actor_id, reason, remarks)
                 values($1, $2, $3, $4, $5, $6, $7)`,
                [mtg.id, e.studentId, prevStatus, e.status, actor.id, 'Meeting held attendance', e.remarks],
              );
            }
          }

          const shortNote = cleanText(input.description, 3000) || null;
          await db.query(
            `update projexa.meetings
             set state = 'completed',
                 outcome = 'held',
                 completed_by = coalesce(completed_by, $2),
                 completed_at = coalesce(completed_at, now()),
                 attendance_finalized_by = $2,
                 attendance_finalized_at = now(),
                 authorized_reporter_id = $3,
                 completion_description = coalesce(completion_description, $4),
                 revision = revision + 1,
                 updated_at = now()
             where id = $1`,
            [mtg.id, actor.id, authorizedReporterId, shortNote],
          );

          await recordMeetingEvent(db, actor, ctx, {
            meetingId: mtg.id,
            kind: 'MEETING_HELD',
            summary: `Meeting held · ${mtg.title} (${presentIds.length}/${entries.length} present)`,
          });
          await recordAuditEvent(db, {
            actorId: actor.id,
            actorRole: actor.role,
            teamId: ctx.id,
            action: 'MEETING_HELD',
            reason: `Marked meeting "${mtg.title}" as Held.`,
            metadata: { meetingId: mtg.id, presentCount: presentIds.length, absentCount: absentIds.length, authorizedReporterId },
          });
          if (presentIds.length > 0) {
            await notifyMeetingUsers(db, presentIds, {
              eventType: 'MEETING_REPORT_REQUIRED',
              title: 'Prepare shared meeting report',
              message: `${actor.fullName} marked "${mtg.title}" as Held. Prepare the shared team meeting report.`,
              meetingId: mtg.id,
              priority: 'important',
              dedupKey: `mtg-rep-req:${mtg.id}:${mtg.revision + 1}`,
            });
          }
          teamIdForSnapshot = ctx.id;
          return { id: mtg.id, state: 'completed', outcome: 'held', authorizedReporterId };
        }

        if (action === 'authorizeReporter') {
          requireMentor('Only the assigned mentor can authorize a meeting reporter.');
          if (mtg.state !== 'completed' || mtg.outcome !== 'held') {
            throw conflict('Reporter authorization is only available for Held meetings.');
          }
          const studentId = uuidParam(input.studentId, 'Student ID');
          const pRes = await db.query(
            `select mp.student_id, ma.status
             from projexa.meeting_participants mp
             join projexa.meeting_attendance ma on ma.meeting_id = mp.meeting_id and ma.student_id = mp.student_id
             where mp.meeting_id = $1 and mp.student_id = $2 and mp.removed_at is null`,
            [mtg.id, studentId],
          );
          if (!pRes.rows[0] || pRes.rows[0].status !== 'present') {
            throw invalid('Only a present participant can be authorized to prepare the meeting report.');
          }
          await db.query(
            `update projexa.meetings set authorized_reporter_id = $2, updated_at = now() where id = $1`,
            [mtg.id, studentId],
          );
          await notifyMeetingUsers(db, [studentId], {
            eventType: 'MEETING_REPORT_AUTHORIZED',
            title: 'Authorized to prepare meeting report',
            message: `${actor.fullName} authorized you to prepare the shared report for "${mtg.title}".`,
            meetingId: mtg.id,
            priority: 'important',
            dedupKey: `mtg-rep-auth:${mtg.id}:${studentId}`,
          });
          return { id: mtg.id, authorizedReporterId: studentId };
        }

        if (action === 'saveMeetingReport' || action === 'submitMeetingReport') {
          requireStudent('Only the authorized team leader or substitute member can prepare the meeting report.');
          if (mtg.state !== 'completed' || mtg.outcome !== 'held') {
            throw conflict('Shared meeting reports are only available for Held meetings.');
          }
          const attCheck = await db.query(
            `select ma.status
             from projexa.meeting_participants mp
             left join projexa.meeting_attendance ma on ma.meeting_id = mp.meeting_id and ma.student_id = mp.student_id
             where mp.meeting_id = $1 and mp.student_id = $2 and mp.removed_at is null`,
            [mtg.id, actor.id],
          );
          const myAtt = attCheck.rows[0]?.status;
          const isAuthSubstitute = mtg.authorized_reporter_id === actor.id;
          const isPresentLeader = ctx.leader_id === actor.id && Boolean(attCheck.rows[0]) && myAtt !== 'absent';
          if (!isAuthSubstitute && !isPresentLeader) {
            throw forbidden('Only the present Team Leader or mentor-authorized member can edit this meeting report.');
          }

          const isSubmit = action === 'submitMeetingReport';
          const meetingNotes = cleanText(input.meetingNotes, 4000);
          if (isSubmit && meetingNotes.length < 5) {
            throw invalid('Enter meeting notes (minimum 5 characters) before submitting.');
          }

          const activeMembers = await getActiveMemberIds(db, ctx.id);
          const activeSet = new Set(activeMembers);

          const rawAccomplished = Array.isArray(input.accomplishedTaskIds) ? input.accomplishedTaskIds : [];
          const accomplishedTaskIds = [...new Set(rawAccomplished.map((id) => uuidParam(id, 'Accomplished task ID')))];
          if (accomplishedTaskIds.length > 0 && mtg.project_id) {
            const tCheck = await db.query(
              `select id from projexa.official_tasks where project_id = $1 and id = any($2::uuid[])`,
              [mtg.project_id, accomplishedTaskIds],
            );
            if (tCheck.rows.length !== accomplishedTaskIds.length) {
              throw invalid('Accomplished tasks must belong to this team project.');
            }
          }

          const rawProposed = Array.isArray(input.proposedTasks) ? input.proposedTasks : [];
          if (rawProposed.length > 20) throw invalid('Propose at most 20 tasks per meeting report.');
          const proposedTasks = rawProposed.map((pt, idx) => {
            const title = cleanText(pt?.title, 160);
            if (title.length < 3) throw invalid(`Task #${idx + 1} title requires at least 3 characters.`);
            const description = cleanText(pt?.description, 2000);
            const rawAssignees = Array.isArray(pt?.assigneeIds) ? pt.assigneeIds : [];
            const assigneeIds = [...new Set(rawAssignees.map((id) => uuidParam(id, 'Assignee ID')))];
            if (assigneeIds.length === 0) throw invalid(`Assign at least one active team member to "${title}".`);
            if (assigneeIds.some((id) => !activeSet.has(id))) {
              throw forbidden('Tasks can only be assigned to active members of this team.');
            }
            const clientKey = cleanText(pt?.clientKey, 64) || `t-${idx + 1}`;
            return { clientKey, title, description, assigneeIds, points: null };
          });

          const existingRes = await db.query(
            `select * from projexa.meeting_reports where meeting_id = $1 for update`,
            [mtg.id],
          );
          const existing = existingRes.rows[0];
          if (existing?.state === 'approved') {
            throw conflict('This meeting report has already been approved.');
          }
          if (existing && input.revision !== undefined && existing.revision !== Number(input.revision)) {
            throw conflict('Meeting report changed since you loaded it. Reload and retry.');
          }

          const nextState = isSubmit
            ? 'submitted'
            : existing?.state === 'changes_requested'
              ? 'changes_requested'
              : 'draft';

          let reportRow;
          if (!existing) {
            reportRow = (
              await db.query(
                `insert into projexa.meeting_reports(
                   meeting_id, team_id, author_id, state, revision,
                   accomplished_task_ids, proposed_tasks, meeting_notes
                 ) values($1, $2, $3, $4, 1, $5::uuid[], $6::jsonb, $7)
                 returning *`,
                [mtg.id, ctx.id, actor.id, nextState, accomplishedTaskIds, JSON.stringify(proposedTasks), meetingNotes],
              )
            ).rows[0];
          } else {
            reportRow = (
              await db.query(
                `update projexa.meeting_reports
                 set author_id = $2,
                     state = $3,
                     revision = revision + 1,
                     accomplished_task_ids = $4::uuid[],
                     proposed_tasks = $5::jsonb,
                     meeting_notes = $6,
                     updated_at = now()
                 where id = $1
                 returning *`,
                [existing.id, actor.id, nextState, accomplishedTaskIds, JSON.stringify(proposedTasks), meetingNotes],
              )
            ).rows[0];
          }

          if (isSubmit) {
            const vRes = await db.query(
              `select coalesce(max(version), 0)::int + 1 as next_v from projexa.meeting_report_versions where report_id = $1`,
              [reportRow.id],
            );
            await db.query(
              `insert into projexa.meeting_report_versions(report_id, version, actor_id, action, payload)
               values($1, $2, $3, 'submitted', $4::jsonb)`,
              [
                reportRow.id,
                vRes.rows[0].next_v,
                actor.id,
                JSON.stringify({ accomplishedTaskIds, proposedTasks, meetingNotes }),
              ],
            );
            await recordMeetingEvent(db, actor, ctx, {
              meetingId: mtg.id,
              kind: 'MEETING_REPORT_SUBMITTED',
              summary: `${actor.fullName} submitted shared meeting report for "${mtg.title}"`,
            });
            await notifyMeetingUsers(db, [ctx.mentor_id], {
              eventType: 'MEETING_REPORT_SUBMITTED',
              title: 'Meeting report submitted for review',
              message: `${actor.fullName} submitted the shared report for "${mtg.title}" (${proposedTasks.length} proposed task(s)).`,
              meetingId: mtg.id,
              priority: 'important',
              dedupKey: `mtg-rep-sub:${mtg.id}:${reportRow.revision}`,
            });
          }

          return { id: reportRow.id, state: reportRow.state, revision: reportRow.revision };
        }

        if (action === 'reviewMeetingReport') {
          requireMentor('Only the assigned mentor can review the shared meeting report.');
          const decision = input.decision;
          if (!['changes_requested', 'minor_edit', 'approved'].includes(decision)) {
            throw invalid('Decision must be changes_requested, minor_edit, or approved.');
          }
          const repRes = await db.query(
            `select * from projexa.meeting_reports where meeting_id = $1 for update`,
            [mtg.id],
          );
          const rep = repRes.rows[0];
          if (!rep) throw notFound('Meeting report has not been created yet.');
          if (rep.state === 'approved') throw conflict('This meeting report has already been approved.');
          if (input.revision !== undefined && rep.revision !== Number(input.revision)) {
            throw conflict('Meeting report changed since you loaded it. Reload and retry.');
          }

          const activeMembers = await getActiveMemberIds(db, ctx.id);
          const activeSet = new Set(activeMembers);
          const memInfoRes = await db.query(
            `select id, full_name as name from projexa.profiles where id = any($1::uuid[])`,
            [activeMembers],
          );
          const nameById = new Map(memInfoRes.rows.map((r) => [r.id, r.name]));

          const feedback = cleanText(input.feedback, 2000);
          if (decision === 'changes_requested') {
            if (feedback.length < 3) throw invalid('Provide feedback (minimum 3 characters) when requesting changes.');
            const upd = (
              await db.query(
                `update projexa.meeting_reports
                 set state = 'changes_requested', mentor_feedback = $2, reviewed_by = $3, reviewed_at = now(),
                     revision = revision + 1, updated_at = now()
                 where id = $1
                 returning *`,
                [rep.id, feedback, actor.id],
              )
            ).rows[0];
            const vRes = await db.query(
              `select coalesce(max(version), 0)::int + 1 as next_v from projexa.meeting_report_versions where report_id = $1`,
              [rep.id],
            );
            await db.query(
              `insert into projexa.meeting_report_versions(report_id, version, actor_id, action, payload, feedback)
               values($1, $2, $3, 'changes_requested', $4::jsonb, $5)`,
              [
                rep.id,
                vRes.rows[0].next_v,
                actor.id,
                JSON.stringify({ accomplishedTaskIds: rep.accomplished_task_ids, proposedTasks: rep.proposed_tasks, meetingNotes: rep.meeting_notes }),
                feedback,
              ],
            );
            await notifyMeetingUsers(db, [rep.author_id], {
              eventType: 'MEETING_REPORT_CHANGES_REQUESTED',
              title: 'Meeting report changes requested',
              message: `${actor.fullName} requested changes on the report for "${mtg.title}": ${feedback}`,
              meetingId: mtg.id,
              priority: 'important',
              dedupKey: `mtg-rep-chg:${mtg.id}:${upd.revision}`,
            });
            return { id: rep.id, state: upd.state, revision: upd.revision };
          }

          const nextNotes = input.meetingNotes !== undefined ? cleanText(input.meetingNotes, 4000) : rep.meeting_notes;
          const nextAccomplished =
            input.accomplishedTaskIds !== undefined
              ? [...new Set((Array.isArray(input.accomplishedTaskIds) ? input.accomplishedTaskIds : []).map((id) => uuidParam(id, 'Task ID')))]
              : rep.accomplished_task_ids;

          const sourceTasks = input.proposedTasks !== undefined ? input.proposedTasks : rep.proposed_tasks;
          const normalizedTasks = (Array.isArray(sourceTasks) ? sourceTasks : []).map((pt, idx) => {
            const title = cleanText(pt?.title, 160);
            if (title.length < 3) throw invalid(`Task #${idx + 1} title requires at least 3 characters.`);
            const description = cleanText(pt?.description, 2000);
            const rawAssignees = Array.isArray(pt?.assigneeIds) ? pt.assigneeIds : [];
            const assigneeIds = [...new Set(rawAssignees.map((id) => uuidParam(id, 'Assignee ID')))];
            if (assigneeIds.length === 0) throw invalid(`Assign at least one active team member to "${title}".`);
            if (assigneeIds.some((id) => !activeSet.has(id))) {
              throw forbidden('Tasks can only be assigned to active members of this team.');
            }
            const ptsRaw = pt?.points;
            const points = ptsRaw === null || ptsRaw === undefined || ptsRaw === '' ? null : Number(ptsRaw);
            if (decision === 'approved') {
              if (!Number.isSafeInteger(points) || points < 1 || points > 10000) {
                throw invalid(`Assign whole-number points (1–10000) to "${title}" before approving.`);
              }
            } else if (points !== null && (!Number.isSafeInteger(points) || points < 1 || points > 10000)) {
              throw invalid(`Points for "${title}" must be a whole number between 1 and 10000.`);
            }
            const clientKey = cleanText(pt?.clientKey, 64) || `t-${idx + 1}`;
            return { clientKey, title, description, assigneeIds, points };
          });

          if (decision === 'minor_edit') {
            const upd = (
              await db.query(
                `update projexa.meeting_reports
                 set meeting_notes = $2, accomplished_task_ids = $3::uuid[], proposed_tasks = $4::jsonb,
                     revision = revision + 1, updated_at = now()
                 where id = $1
                 returning *`,
                [rep.id, nextNotes, nextAccomplished, JSON.stringify(normalizedTasks)],
              )
            ).rows[0];
            const vRes = await db.query(
              `select coalesce(max(version), 0)::int + 1 as next_v from projexa.meeting_report_versions where report_id = $1`,
              [rep.id],
            );
            await db.query(
              `insert into projexa.meeting_report_versions(report_id, version, actor_id, action, payload, feedback)
               values($1, $2, $3, 'minor_edit', $4::jsonb, $5)`,
              [
                rep.id,
                vRes.rows[0].next_v,
                actor.id,
                JSON.stringify({ accomplishedTaskIds: nextAccomplished, proposedTasks: normalizedTasks, meetingNotes: nextNotes }),
                feedback || null,
              ],
            );
            return { id: rep.id, state: upd.state, revision: upd.revision };
          }

          // decision === 'approved'
          const projRes = await db.query(
            `select id, state, approved_version_id from projexa.projects where team_id = $1`,
            [ctx.id],
          );
          const proj = projRes.rows[0];
          if (normalizedTasks.length > 0 && (!proj || proj.state !== 'approved' || !proj.approved_version_id)) {
            throw conflict('Team must have an approved project before meeting report tasks can become official tasks.');
          }

          let nextMeetingId = mtg.next_meeting_id ?? null;
          let nextDueDate = null;
          if (input.nextMeeting && typeof input.nextMeeting === 'object') {
            const nmBody = meetingScheduleBody({
              ...input.nextMeeting,
              title: input.nextMeeting.title || `Follow-up: ${mtg.title}`,
              agenda: input.nextMeeting.agenda || `Review tasks assigned in ${mtg.title}`,
              participantIds: activeMembers,
            });
            await checkScheduleConflicts(db, {
              mentorId: ctx.mentor_id,
              studentIds: activeMembers,
              startsAt: nmBody.startsAt,
              endsAt: nmBody.endsAt,
            });
            const nmIns = await db.query(
              `insert into projexa.meetings(
                 session_id, team_id, project_id, milestone_id, origin, organizer_id,
                 title, agenda, instructions, mode, venue, starts_at, ends_at, state
               )
               values($1, $2, $3, null, 'mentor_created', $4, $5, $6, $7, $8, $9, $10::timestamptz, $11::timestamptz, 'scheduled')
               returning id`,
              [
                ctx.session_id,
                ctx.id,
                proj?.id ?? mtg.project_id ?? null,
                actor.id,
                nmBody.title,
                nmBody.agenda,
                nmBody.instructions,
                nmBody.mode,
                nmBody.venue,
                nmBody.startsAt.toISOString(),
                nmBody.endsAt.toISOString(),
              ],
            );
            nextMeetingId = nmIns.rows[0].id;
            nextDueDate = nmBody.meetingDate;
            for (const sid of activeMembers) {
              await db.query(
                `insert into projexa.meeting_participants(meeting_id, student_id, added_by) values($1, $2, $3)`,
                [nextMeetingId, sid, actor.id],
              );
            }
            await db.query(
              `update projexa.meetings set next_meeting_id = $2, updated_at = now() where id = $1`,
              [mtg.id, nextMeetingId],
            );
            await notifyMeetingUsers(db, activeMembers, {
              eventType: 'MEETING_SCHEDULED',
              title: 'Next meeting scheduled',
              message: `${actor.fullName} scheduled "${nmBody.title}" on ${nmBody.meetingDate} at ${nmBody.startTime} IST.`,
              meetingId: nextMeetingId,
              dedupKey: `mtg-new:${nextMeetingId}`,
            });
          } else if (nextMeetingId) {
            const nmRow = (
              await db.query(`select (starts_at at time zone 'Asia/Kolkata')::date::text as d from projexa.meetings where id = $1`, [nextMeetingId])
            ).rows[0];
            nextDueDate = nmRow?.d ?? null;
          }

          const createdTaskIds = [];
          for (const pt of normalizedTasks) {
            const existingTaskRes = await db.query(
              `select id from projexa.official_tasks where source_meeting_id = $1 and source_report_task_key = $2`,
              [mtg.id, pt.clientKey],
            );
            if (existingTaskRes.rows[0]) {
              createdTaskIds.push(existingTaskRes.rows[0].id);
              continue;
            }
            const n = pt.assigneeIds.length;
            const baseShare = Math.floor(100 / n);
            const remShare = 100 - baseShare * n;
            const owners = pt.assigneeIds.map((id, i) => ({
              id,
              name: nameById.get(id) ?? 'Team member',
              share: i === 0 ? baseShare + remShare : baseShare,
            }));
            const taskBodyPayload = {
              title: pt.title,
              description: pt.description || pt.title,
              due: nextDueDate,
              points: pt.points,
              evidence: 'Upload development evidence for mentor verification.',
              owners,
              dependencies: [],
            };
            const qRes = await db.query(
              `insert into projexa.task_proposals(project_id, draft, state, revision, author)
               values($1, $2::jsonb, 'certified', 1, $3)
               returning id`,
              [proj.id, JSON.stringify(taskBodyPayload), actor.id],
            );
            const taskId = qRes.rows[0].id;
            const vRes = await db.query(
              `insert into projexa.task_versions(proposal_id, revision, body, actor)
               values($1, 1, $2::jsonb, $3)
               returning id`,
              [taskId, JSON.stringify(taskBodyPayload), actor.id],
            );
            const versionId = vRes.rows[0].id;
            await db.query(
              `insert into projexa.task_decisions(version_id, actor, decision, reason, certified)
               values($1, $2, 'certified', $3, $4::jsonb)`,
              [versionId, actor.id, `Approved from meeting "${mtg.title}"`, JSON.stringify(taskBodyPayload)],
            );
            await db.query(
              `insert into projexa.official_tasks(
                 id, project_id, certification, position, title, due_on, points,
                 requires_evidence, task_owners, evidence_owners, origin, originator_id,
                 source_meeting_id, source_report_task_key
               )
               select
                 $1, $2, $3, coalesce(max(position), 0) + 1, $4, $5::date, $6,
                 true, $7::jsonb, $7::jsonb, 'mentor_assigned', $8, $9, $10
               from projexa.official_tasks
               where project_id = $2 and state = 'todo'`,
              [taskId, proj.id, versionId, pt.title, nextDueDate, pt.points, JSON.stringify(owners), actor.id, mtg.id, pt.clientKey],
            );
            createdTaskIds.push(taskId);

            await notifyMeetingUsers(db, pt.assigneeIds, {
              eventType: 'OFFICIAL_TASK_ASSIGNED',
              title: 'Task assigned from meeting report',
              message: `${actor.fullName} approved "${pt.title}" (${pt.points} pts${nextDueDate ? `, due ${nextDueDate}` : ''}).`,
              meetingId: mtg.id,
              priority: 'important',
              dedupKey: `mtg-task:${mtg.id}:${pt.clientKey}`,
            });
          }

          // Carry forward incomplete tasks by updating their deadline to nextDueDate (never duplicating rows)
          if (proj?.id && nextDueDate) {
            await db.query(
              `update projexa.official_tasks
               set due_on = $2::date, updated_at = now()
               where project_id = $1
                 and state in ('todo', 'in_progress', 'in_review')
                 and (due_on is null or source_meeting_id = $3)`,
              [proj.id, nextDueDate, mtg.id],
            );
          }

          const upd = (
            await db.query(
              `update projexa.meeting_reports
               set state = 'approved',
                   meeting_notes = $2,
                   accomplished_task_ids = $3::uuid[],
                   proposed_tasks = $4::jsonb,
                   mentor_feedback = $5,
                   reviewed_by = $6,
                   reviewed_at = now(),
                   approved_task_ids = $7::uuid[],
                   revision = revision + 1,
                   updated_at = now()
               where id = $1
               returning *`,
              [rep.id, nextNotes, nextAccomplished, JSON.stringify(normalizedTasks), feedback || null, actor.id, createdTaskIds],
            )
          ).rows[0];
          const rvRes = await db.query(
            `select coalesce(max(version), 0)::int + 1 as next_v from projexa.meeting_report_versions where report_id = $1`,
            [rep.id],
          );
          await db.query(
            `insert into projexa.meeting_report_versions(report_id, version, actor_id, action, payload, feedback)
             values($1, $2, $3, 'approved', $4::jsonb, $5)`,
            [
              rep.id,
              rvRes.rows[0].next_v,
              actor.id,
              JSON.stringify({ accomplishedTaskIds: nextAccomplished, proposedTasks: normalizedTasks, meetingNotes: nextNotes, approvedTaskIds: createdTaskIds }),
              feedback || null,
            ],
          );
          await recordMeetingEvent(db, actor, ctx, {
            meetingId: mtg.id,
            kind: 'MEETING_REPORT_APPROVED',
            summary: `Meeting report approved · ${mtg.title} (${createdTaskIds.length} official task(s) created)`,
          });
          await recordAuditEvent(db, {
            actorId: actor.id,
            actorRole: actor.role,
            teamId: ctx.id,
            action: 'MEETING_REPORT_APPROVED',
            reason: `Approved meeting report for "${mtg.title}".`,
            metadata: { meetingId: mtg.id, reportId: rep.id, createdTaskIds, nextMeetingId },
          });
          await notifyMeetingUsers(db, activeMembers, {
            eventType: 'MEETING_REPORT_APPROVED',
            title: 'Meeting report approved',
            message: `${actor.fullName} approved the meeting report for "${mtg.title}" (${createdTaskIds.length} official task(s) added).`,
            meetingId: mtg.id,
            priority: 'important',
            dedupKey: `mtg-rep-app:${mtg.id}`,
          });
          teamIdForSnapshot = ctx.id;
          return { id: rep.id, state: 'approved', approvedTaskIds: createdTaskIds, nextMeetingId, revision: upd.revision };
        }

        if (action === 'markAttendance') {
          requireMentor('Only the assigned mentor can record official attendance.');
          if (mtg.state === 'cancelled') {
            throw conflict('Attendance cannot be recorded for a cancelled meeting.');
          }
          if (mtg.state !== 'completed' && new Date(mtg.starts_at).getTime() > Date.now()) {
            throw conflict('Attendance cannot be finalized for a future meeting.');
          }
          const description = cleanText(input.description, 3000);
          if (mtg.state === 'scheduled' && description.length < 5) {
            throw invalid('Use Complete Meeting and provide a mandatory meeting description (minimum 5 characters).');
          }
          const entries = attendanceEntriesInput(input.entries);
          const rosterRes = await db.query(
            `select student_id from projexa.meeting_participants where meeting_id = $1 and removed_at is null`,
            [mtg.id],
          );
          const expectedIds = rosterRes.rows.map((r) => r.student_id);
          const expectedSet = new Set(expectedIds);
          if (entries.some((e) => !expectedSet.has(e.studentId))) {
            throw invalid('Attendance can only be marked for expected meeting participants.');
          }
          if (entries.length !== expectedIds.length) {
            throw invalid('Mark Present or Absent for every expected participant before saving attendance.');
          }

          const curAttRes = await db.query(
            `select student_id, status from projexa.meeting_attendance where meeting_id = $1`,
            [mtg.id],
          );
          const prevMap = new Map(curAttRes.rows.map((r) => [r.student_id, r.status]));

          for (const e of entries) {
            const prevStatus = prevMap.get(e.studentId) ?? null;
            await db.query(
              `insert into projexa.meeting_attendance(meeting_id, student_id, status, remarks, recorded_by)
               values($1, $2, $3, $4, $5)
               on conflict (meeting_id, student_id) do update
               set status = excluded.status, remarks = excluded.remarks, recorded_by = excluded.recorded_by,
                   recorded_at = now(), revision = projexa.meeting_attendance.revision + 1`,
              [mtg.id, e.studentId, e.status, e.remarks, actor.id],
            );
            if (prevStatus !== e.status) {
              await db.query(
                `insert into projexa.attendance_history(meeting_id, student_id, previous_status, new_status, actor_id, reason, remarks)
                 values($1, $2, $3, $4, $5, $6, $7)`,
                [
                  mtg.id,
                  e.studentId,
                  prevStatus,
                  e.status,
                  actor.id,
                  prevStatus ? 'Mentor attendance update' : 'Initial attendance recording',
                  e.remarks,
                ],
              );
            }
          }

          await db.query(
            `update projexa.meetings
             set state = 'completed',
                 completed_by = coalesce(completed_by, $2),
                 completed_at = coalesce(completed_at, now()),
                 attendance_finalized_by = $2,
                 attendance_finalized_at = now(),
                 completion_description = coalesce(completion_description, nullif($3, '')),
                 revision = revision + 1,
                 updated_at = now()
             where id = $1`,
            [mtg.id, actor.id, description || null],
          );

          const effectiveDesc = (mtg.completion_description ?? description ?? '').trim();
          const newlyPresentIds = entries
            .filter((e) => e.status === 'present' && prevMap.get(e.studentId) !== 'present')
            .map((e) => e.studentId);
          if (effectiveDesc && newlyPresentIds.length > 0) {
            const unsubmittedRes = await db.query(
              `select u.student_id
               from unnest($2::uuid[]) as u(student_id)
               where not exists (
                 select 1 from projexa.meeting_verifications mv
                 where mv.meeting_id = $1 and mv.student_id = u.student_id
               )`,
              [mtg.id, newlyPresentIds],
            );
            const notifyIds = unsubmittedRes.rows.map((r) => r.student_id);
            if (notifyIds.length > 0) {
              await notifyMeetingUsers(db, notifyIds, {
                eventType: 'MEETING_VERIFICATION_REQUIRED',
                title: 'Submit meeting summary',
                message: `${actor.fullName} updated attendance for "${mtg.title}". Submit your individual meeting description to verify this meeting.`,
                meetingId: mtg.id,
                priority: 'important',
                dedupKey: `mtg-verif-req:${mtg.id}:${mtg.revision + 1}`,
              });
            }
          }

          await recordMeetingEvent(db, actor, ctx, {
            meetingId: mtg.id,
            kind: 'MEETING_ATTENDANCE_FINALIZED',
            summary: `Attendance recorded · ${mtg.title} (${entries.filter((e) => e.status === 'present').length}/${entries.length} present)`,
          });
          await recordAuditEvent(db, {
            actorId: actor.id,
            actorRole: actor.role,
            teamId: ctx.id,
            action: 'ATTENDANCE_FINALIZED',
            reason: `Recorded attendance for "${mtg.title}".`,
            metadata: {
              meetingId: mtg.id,
              teamId: ctx.id,
              presentCount: entries.filter((e) => e.status === 'present').length,
              absentCount: entries.filter((e) => e.status === 'absent').length,
            },
          });
          await notifyMeetingUsers(db, expectedIds, {
            eventType: 'ATTENDANCE_FINALIZED',
            title: 'Meeting attendance recorded',
            message: `${actor.fullName} finalized attendance for "${mtg.title}".`,
            meetingId: mtg.id,
            dedupKey: `mtg-att:${mtg.id}:${mtg.revision + 1}`,
          });
          teamIdForSnapshot = ctx.id;

          return { id: mtg.id, state: 'completed' };
        }

        if (action === 'requestAttendanceCorrection') {
          requireStudent('Only participants can request attendance corrections.');
          if (mtg.state !== 'completed') {
            throw conflict('Attendance correction requests are only allowed for completed meetings.');
          }
          const reason = cleanText(input.reason, 1000);
          if (reason.length < 3) throw invalid('Provide a short reason for your attendance correction request.');
          const attRes = await db.query(
            `select a.*, p.removed_at
             from projexa.meeting_attendance a
             join projexa.meeting_participants p on p.meeting_id = a.meeting_id and p.student_id = a.student_id
             where a.meeting_id = $1 and a.student_id = $2`,
            [mtg.id, actor.id],
          );
          const att = attRes.rows[0];
          if (!att || att.removed_at) {
            throw forbidden('No eligible attendance record found for your account on this meeting.');
          }
          const requestedStatus = attendanceStatusValue(
            input.requestedStatus ?? (att.status === 'present' ? 'absent' : 'present'),
          );
          if (requestedStatus === att.status) {
            throw invalid('Requested status must differ from your current recorded attendance.');
          }
          const dupCheck = await db.query(
            `select id from projexa.attendance_correction_requests where meeting_id = $1 and student_id = $2 and state = 'pending'`,
            [mtg.id, actor.id],
          );
          if (dupCheck.rows.length > 0) {
            throw conflict('You already have a pending attendance correction request for this meeting.');
          }
          const ins = await db.query(
            `insert into projexa.attendance_correction_requests(
               meeting_id, student_id, previous_status, requested_status, attendance_revision, reason
             )
             values($1, $2, $3, $4, $5, $6)
             returning id`,
            [mtg.id, actor.id, att.status, requestedStatus, att.revision, reason],
          );

          await recordAuditEvent(db, {
            actorId: actor.id,
            actorRole: actor.role,
            teamId: ctx.id,
            action: 'ATTENDANCE_CORRECTION_REQUESTED',
            reason,
            metadata: { meetingId: mtg.id, correctionId: ins.rows[0].id, previousStatus: att.status, requestedStatus },
          });
          await notifyMeetingUsers(db, [ctx.mentor_id], {
            eventType: 'ATTENDANCE_CORRECTION_REQUESTED',
            title: 'Attendance correction requested',
            message: `${actor.fullName} requested changing attendance from ${att.status} to ${requestedStatus} for "${mtg.title}".`,
            meetingId: mtg.id,
            hrefRoleMap: { [ctx.mentor_id]: `/mentor/meetings?item=${mtg.id}` },
            priority: 'important',
            dedupKey: `att-corr-req:${ins.rows[0].id}`,
          });

          return { id: ins.rows[0].id };
        }

        if (action === 'reviewAttendanceCorrection') {
          requireMentor('Only the assigned mentor can review attendance correction requests.');
          const corrId = uuidParam(input.correctionId, 'Correction Request ID');
          const cRes = await db.query(
            `select * from projexa.attendance_correction_requests where id = $1 and meeting_id = $2 for update`,
            [corrId, mtg.id],
          );
          const corr = cRes.rows[0];
          if (!corr) throw notFound('Attendance correction request not found.');
          if (corr.state !== 'pending') throw conflict('This attendance correction request has already been decided.');
          const decision = input.decision;
          if (!['approved', 'rejected'].includes(decision)) {
            throw invalid('Decision must be approved or rejected.');
          }
          const reason = cleanText(input.reason, 1000);
          if (reason.length < 3) throw invalid('Provide a meaningful decision reason (minimum 3 characters).');

          await db.query(
            `update projexa.attendance_correction_requests
             set state = $2, reviewer_id = $3, decision_reason = $4, decided_at = now()
             where id = $1`,
            [corr.id, decision, actor.id, reason],
          );

          if (decision === 'approved') {
            teamIdForSnapshot = ctx.id;
            const attRes = await db.query(
              `select status from projexa.meeting_attendance where meeting_id = $1 and student_id = $2`,
              [mtg.id, corr.student_id],
            );
            const curStatus = attRes.rows[0]?.status ?? corr.previous_status;
            await db.query(
              `update projexa.meeting_attendance
               set status = $3, recorded_by = $4, recorded_at = now(), revision = revision + 1
               where meeting_id = $1 and student_id = $2`,
              [mtg.id, corr.student_id, corr.requested_status, actor.id],
            );
            await db.query(
              `insert into projexa.attendance_history(
                 meeting_id, student_id, previous_status, new_status, actor_id, reason, correction_request_id
               )
               values($1, $2, $3, $4, $5, $6, $7)`,
              [mtg.id, corr.student_id, curStatus, corr.requested_status, actor.id, reason, corr.id],
            );
          }

          await recordAuditEvent(db, {
            actorId: actor.id,
            actorRole: actor.role,
            teamId: ctx.id,
            action: decision === 'approved' ? 'ATTENDANCE_CORRECTION_APPROVED' : 'ATTENDANCE_CORRECTION_REJECTED',
            reason,
            metadata: { meetingId: mtg.id, correctionId: corr.id, studentId: corr.student_id },
          });
          await notifyMeetingUsers(db, [corr.student_id], {
            eventType: decision === 'approved' ? 'ATTENDANCE_CORRECTION_APPROVED' : 'ATTENDANCE_CORRECTION_REJECTED',
            title: decision === 'approved' ? 'Attendance correction approved' : 'Attendance correction denied',
            message: `${actor.fullName} ${decision === 'approved' ? `updated your attendance to ${corr.requested_status}` : 'denied your correction request'} for "${mtg.title}". Reason: ${reason}`,
            meetingId: mtg.id,
            priority: 'important',
            dedupKey: `att-corr-dec:${corr.id}`,
          });
          if (decision === 'approved' && corr.requested_status === 'present' && mtg.completion_description?.trim()) {
            const hasSum = await db.query(
              `select 1 from projexa.meeting_verifications where meeting_id = $1 and student_id = $2`,
              [mtg.id, corr.student_id],
            );
            if (!hasSum.rows[0]) {
              await notifyMeetingUsers(db, [corr.student_id], {
                eventType: 'MEETING_VERIFICATION_REQUIRED',
                title: 'Submit meeting summary',
                message: `Your attendance for "${mtg.title}" was updated to Present. Submit your meeting summary to verify this meeting.`,
                meetingId: mtg.id,
                priority: 'important',
                dedupKey: `mtg-verif-corr:${mtg.id}:${corr.student_id}:${Date.now()}`,
              });
            }
          }

          return { id: corr.id, state: decision };
        }

        if (action === 'correctAttendance') {
          requireMentor('Only the assigned mentor can directly correct attendance.');
          if (mtg.state !== 'completed') {
            throw conflict('Direct attendance corrections apply to completed meetings.');
          }
          const studentId = uuidParam(input.studentId, 'Student ID');
          const newStatus = attendanceStatusValue(input.status);
          const reason = cleanText(input.reason, 1000);
          const remarks = cleanText(input.remarks, 500);
          if (reason.length < 3) throw invalid('Provide a meaningful reason for correcting attendance.');
          teamIdForSnapshot = ctx.id;

          const attRes = await db.query(
            `select status from projexa.meeting_attendance where meeting_id = $1 and student_id = $2`,
            [mtg.id, studentId],
          );
          if (attRes.rows.length === 0) throw notFound('Attendance record not found for this student.');
          const prevStatus = attRes.rows[0].status;

          await db.query(
            `update projexa.meeting_attendance
             set status = $3, remarks = coalesce(nullif($4, ''), remarks),
                 recorded_by = $5, recorded_at = now(), revision = revision + 1
             where meeting_id = $1 and student_id = $2`,
            [mtg.id, studentId, newStatus, remarks, actor.id],
          );
          await db.query(
            `insert into projexa.attendance_history(meeting_id, student_id, previous_status, new_status, actor_id, reason, remarks)
             values($1, $2, $3, $4, $5, $6, $7)`,
            [mtg.id, studentId, prevStatus, newStatus, actor.id, reason, remarks],
          );
          await recordAuditEvent(db, {
            actorId: actor.id,
            actorRole: actor.role,
            teamId: ctx.id,
            action: 'ATTENDANCE_CORRECTED_DIRECTLY',
            reason,
            metadata: { meetingId: mtg.id, studentId, previousStatus: prevStatus, newStatus },
          });
          await notifyMeetingUsers(db, [studentId], {
            eventType: 'ATTENDANCE_CORRECTED',
            title: 'Attendance updated by mentor',
            message: `${actor.fullName} updated your attendance for "${mtg.title}" from ${prevStatus} to ${newStatus}. Reason: ${reason}`,
            meetingId: mtg.id,
            priority: 'important',
            dedupKey: `att-dir:${mtg.id}:${studentId}:${Date.now()}`,
          });
          if (newStatus === 'present' && prevStatus !== 'present' && mtg.completion_description?.trim()) {
            const hasSum = await db.query(
              `select 1 from projexa.meeting_verifications where meeting_id = $1 and student_id = $2`,
              [mtg.id, studentId],
            );
            if (!hasSum.rows[0]) {
              await notifyMeetingUsers(db, [studentId], {
                eventType: 'MEETING_VERIFICATION_REQUIRED',
                title: 'Submit meeting summary',
                message: `Your attendance for "${mtg.title}" was updated to Present. Submit your meeting summary to verify this meeting.`,
                meetingId: mtg.id,
                priority: 'important',
                dedupKey: `mtg-verif-dir:${mtg.id}:${studentId}:${Date.now()}`,
              });
            }
          }
          return { id: mtg.id, studentId, status: newStatus };
        }

        if (action === 'saveJournal') {
          requireMentor('Only the assigned mentor can publish or update the official meeting journal.');
          if (mtg.state === 'cancelled') {
            throw conflict('Cannot create a journal for a cancelled meeting.');
          }
          if (mtg.state !== 'completed' && new Date(mtg.starts_at).getTime() > Date.now()) {
            throw conflict('Journals can be recorded once a meeting has taken place.');
          }
          const body = journalBodyInput(input.body ?? input);
          const existing = await db.query(`select * from projexa.meeting_journals where meeting_id = $1 for update`, [mtg.id]);
          let journalId;
          let nextVer = 1;
          if (existing.rows.length === 0) {
            const ins = await db.query(
              `insert into projexa.meeting_journals(
                 meeting_id, author_id, discussion_summary, mentor_feedback, decisions_made, next_meeting_suggestion, version
               )
               values($1, $2, $3, $4, $5, $6, 1)
               returning id`,
              [mtg.id, actor.id, body.discussionSummary, body.mentorFeedback, body.decisionsMade, body.nextMeetingSuggestion],
            );
            journalId = ins.rows[0].id;
          } else {
            const cur = existing.rows[0];
            nextVer = cur.version + 1;
            if (!body.changeReason || body.changeReason.length < 3) {
              throw invalid('Provide a concise reason when updating a published meeting journal.');
            }
            journalId = cur.id;
            await db.query(
              `update projexa.meeting_journals
               set discussion_summary = $2, mentor_feedback = $3, decisions_made = $4,
                   next_meeting_suggestion = $5, version = $6, updated_at = now()
               where id = $1`,
              [journalId, body.discussionSummary, body.mentorFeedback, body.decisionsMade, body.nextMeetingSuggestion, nextVer],
            );
          }

          await db.query(
            `insert into projexa.meeting_journal_versions(
               journal_id, version, discussion_summary, mentor_feedback, decisions_made,
               next_meeting_suggestion, change_reason, actor_id
             )
             values($1, $2, $3, $4, $5, $6, $7, $8)`,
            [
              journalId,
              nextVer,
              body.discussionSummary,
              body.mentorFeedback,
              body.decisionsMade,
              body.nextMeetingSuggestion,
              body.changeReason || 'Initial official journal publication',
              actor.id,
            ],
          );

          const pRes = await db.query(
            `select student_id from projexa.meeting_participants where meeting_id = $1 and removed_at is null`,
            [mtg.id],
          );
          const recipientIds = pRes.rows.map((r) => r.student_id);

          await recordMeetingEvent(db, actor, ctx, {
            meetingId: mtg.id,
            kind: nextVer === 1 ? 'MEETING_JOURNAL_PUBLISHED' : 'MEETING_JOURNAL_UPDATED',
            summary: `Official meeting journal ${nextVer === 1 ? 'published' : `updated (v${nextVer})`} · ${mtg.title}`,
            reason: body.changeReason || null,
          });
          await recordAuditEvent(db, {
            actorId: actor.id,
            actorRole: actor.role,
            teamId: ctx.id,
            action: nextVer === 1 ? 'MEETING_JOURNAL_PUBLISHED' : 'MEETING_JOURNAL_UPDATED',
            reason: body.changeReason || `Published official journal for "${mtg.title}".`,
            metadata: { meetingId: mtg.id, journalId, version: nextVer },
          });
          await notifyMeetingUsers(db, recipientIds, {
            eventType: 'MEETING_JOURNAL_PUBLISHED',
            title: nextVer === 1 ? 'Meeting journal published' : 'Meeting journal updated',
            message: `${actor.fullName} ${nextVer === 1 ? 'published' : 'updated'} the official journal for "${mtg.title}".`,
            meetingId: mtg.id,
            dedupKey: `mtg-jrn:${mtg.id}:${nextVer}`,
          });

          return { id: journalId, version: nextVer };
        }

        if (action === 'saveStudentNote') {
          requireStudent('Only student participants can save personal meeting notes.');
          const partRes = await db.query(
            `select 1 from projexa.meeting_participants where meeting_id = $1 and student_id = $2`,
            [mtg.id, actor.id],
          );
          if (partRes.rows.length === 0) {
            throw forbidden('You must be a participant of this meeting to save notes.');
          }
          const content = cleanText(input.content, 4000);
          await db.query(
            `insert into projexa.student_meeting_notes(meeting_id, student_id, content)
             values($1, $2, $3)
             on conflict (meeting_id, student_id) do update
             set content = excluded.content, updated_at = now()`,
            [mtg.id, actor.id, content],
          );
          return { id: mtg.id, saved: true };
        }

        if (action === 'addActionItem') {
          requireMentor('Only the assigned mentor can record meeting action items.');
          if (mtg.state === 'cancelled') {
            throw conflict('Cannot add action items to a cancelled meeting.');
          }
          const body = actionItemInput(input.body ?? input);
          if (body.milestoneId) {
            await validateProjectAndMilestone(db, ctx, ctx.project_id, body.milestoneId);
          }
          if (body.assigneeIds.length > 0) {
            const partRes = await db.query(
              `select student_id from projexa.meeting_participants where meeting_id = $1`,
              [mtg.id],
            );
            const allowed = new Set(partRes.rows.map((r) => r.student_id));
            if (body.assigneeIds.some((id) => !allowed.has(id))) {
              throw invalid('Action item assignees must be participants of this meeting.');
            }
          }
          const ins = await db.query(
            `insert into projexa.meeting_action_items(
               meeting_id, title, description, assignee_ids, due_on, milestone_id, created_by
             )
             values($1, $2, $3, $4::jsonb, $5::date, $6, $7)
             returning id`,
            [mtg.id, body.title, body.description, JSON.stringify(body.assigneeIds), body.dueOn, body.milestoneId, actor.id],
          );
          await recordAuditEvent(db, {
            actorId: actor.id,
            actorRole: actor.role,
            teamId: ctx.id,
            action: 'MEETING_ACTION_ITEM_CREATED',
            reason: `Added action item "${body.title}" to "${mtg.title}".`,
            metadata: { meetingId: mtg.id, actionItemId: ins.rows[0].id },
          });
          if (body.assigneeIds.length > 0) {
            await notifyMeetingUsers(db, body.assigneeIds, {
              eventType: 'MEETING_ACTION_ITEM_ADDED',
              title: 'New meeting action item',
              message: `${actor.fullName} assigned action item "${body.title}" from "${mtg.title}".`,
              meetingId: mtg.id,
              dedupKey: `mtg-ai:${ins.rows[0].id}`,
            });
          }
          return { id: ins.rows[0].id };
        }

        if (action === 'convertActionItemToTask') {
          requireStudent('Only active team students can convert action items into task proposals.');
          if (!ctx.project_id || !ctx.approved_version_id) {
            throw conflict('An approved project is required before converting an action item into a task proposal.');
          }
          const actionItemId = uuidParam(input.actionItemId, 'Action Item ID');
          const aiRes = await db.query(
            `select * from projexa.meeting_action_items where id = $1 and meeting_id = $2 for update`,
            [actionItemId, mtg.id],
          );
          const ai = aiRes.rows[0];
          if (!ai) throw notFound('Meeting action item not found.');
          if (ai.task_proposal_id) {
            throw conflict('This action item has already been converted into a task proposal.');
          }

          const activeMembers = await getActiveMemberIds(db, ctx.id);
          const activeSet = new Set(activeMembers);
          const suggested = (Array.isArray(ai.assignee_ids) ? ai.assignee_ids : []).filter((id) => activeSet.has(id));
          const ownersInput = suggested.length ? suggested : [actor.id];
          const baseShare = Math.floor(100 / ownersInput.length);
          const remainder = 100 - baseShare * ownersInput.length;
          const owners = ownersInput.map((id, idx) => ({
            id,
            share: idx === 0 ? baseShare + remainder : baseShare,
          }));

          const draftBody = {
            title: ai.title,
            description: ai.description || `Follow-up from meeting "${mtg.title}".`,
            outcome: ai.description || `Complete ${ai.title}`,
            effort: '',
            deliverables: '',
            evidence: '',
            priority: 'normal',
            start: formatIstParts(new Date()).dateIst,
            due: ai.due_on ? new Date(ai.due_on).toISOString().slice(0, 10) : '',
            points: 10,
            milestoneId: ai.milestone_id ?? mtg.milestone_id ?? null,
            owners,
            dependencies: [],
          };

          const propIns = await db.query(
            `insert into projexa.task_proposals(project_id, state, draft, author)
             values($1, 'draft', $2::jsonb, $3)
             returning id`,
            [ctx.project_id, JSON.stringify(draftBody), actor.id],
          );
          const taskProposalId = propIns.rows[0].id;

          await db.query(
            `update projexa.meeting_action_items set task_proposal_id = $2 where id = $1`,
            [ai.id, taskProposalId],
          );

          await recordAuditEvent(db, {
            actorId: actor.id,
            actorRole: actor.role,
            teamId: ctx.id,
            action: 'MEETING_ACTION_CONVERTED_TO_TASK_PROPOSAL',
            reason: `Converted action item "${ai.title}" into task proposal draft.`,
            metadata: { meetingId: mtg.id, actionItemId: ai.id, taskProposalId },
          });

          return { id: ai.id, taskProposalId, projectId: ctx.project_id };
        }

        throw invalid(`Unsupported meeting action: ${action}`);
      });
      if (
        teamIdForSnapshot &&
        ['markAttendance', 'recordAttendance', 'reviewAttendanceCorrection', 'correctAttendance', 'cancelMeeting'].includes(input?.action)
      ) {
        await safeRecordTeamSnapshot(pool, teamIdForSnapshot, `meeting_${input.action}`);
      }
      return result;
    },

    async uploadAttachment(actor, meetingId, validatedFile) {
      if (actor.role === 'admin') {
        throw forbidden('Administrators have read-only access and cannot upload meeting attachments.');
      }
      if (!storage) throw new Error('Storage adapter not configured.');
      const mId = uuidParam(meetingId, 'Meeting ID');
      const mRes = await pool.query(`select * from projexa.meetings where id = $1`, [mId]);
      const mtg = mRes.rows[0];
      if (!mtg) throw notFound('Meeting not found.');
      const ctx = await loadTeamContext(pool, actor, mtg.team_id, { forWrite: true });
      if (mtg.state === 'cancelled') {
        throw conflict('Cannot upload attachments to a cancelled meeting.');
      }

      const key = `meetings/${mtg.id}/${randomUUID()}.${validatedFile.ext}`;
      await storage.put(key, validatedFile.buffer);

      try {
        const ins = await pool.query(
          `insert into projexa.meeting_attachments(
             meeting_id, uploaded_by, original_name, mime_type, size_bytes, sha256, storage_key
           )
           values($1, $2, $3, $4, $5, $6, $7)
           returning id, original_name as "originalName", mime_type as "mimeType", size_bytes as "sizeBytes", created_at::text as "createdAt"`,
          [
            mtg.id,
            actor.id,
            validatedFile.filename,
            validatedFile.type,
            validatedFile.buffer.length,
            validatedFile.checksum,
            key,
          ],
        );
        await recordAuditEvent(pool, {
          actorId: actor.id,
          actorRole: actor.role,
          teamId: ctx.id,
          action: 'MEETING_ATTACHMENT_UPLOADED',
          reason: `Uploaded meeting attachment "${validatedFile.filename}".`,
          metadata: { meetingId: mtg.id, attachmentId: ins.rows[0].id },
        });
        return ins.rows[0];
      } catch (err) {
        await storage.remove(key).catch(() => {});
        throw err;
      }
    },

    async getAttachmentContent(actor, meetingId, attachmentId, { inline = false } = {}) {
      if (!storage) throw new Error('Storage adapter not configured.');
      const mId = uuidParam(meetingId, 'Meeting ID');
      const aId = uuidParam(attachmentId, 'Attachment ID');
      const res = await pool.query(
        `select a.*, m.team_id
         from projexa.meeting_attachments a
         join projexa.meetings m on m.id = a.meeting_id
         where a.id = $1 and a.meeting_id = $2`,
        [aId, mId],
      );
      const att = res.rows[0];
      if (!att) throw notFound('Meeting attachment not found.');
      await loadTeamContext(pool, actor, att.team_id, { forWrite: false });
      const buffer = await storage.get(att.storage_key);
      const previewable = ['application/pdf', 'image/png', 'image/jpeg', 'text/plain'].includes(att.mime_type);
      return {
        buffer,
        contentType: att.mime_type,
        filename: att.original_name,
        disposition: inline && previewable ? 'inline' : 'attachment',
      };
    },

    async adminMeetingsMonitoring(actor, query = {}) {
      if (actor.role !== 'admin') throw forbidden();
      const mentorId = query.mentorId ? uuidParam(query.mentorId, 'Mentor ID') : null;
      const sessionId = query.sessionId ? uuidParam(query.sessionId, 'Session ID') : null;
      const department = cleanText(query.department, 100);
      const stateFilter = ['scheduled', 'completed', 'cancelled'].includes(query.state) ? query.state : '';
      const modeFilter = ['online', 'offline'].includes(query.mode) ? query.mode : '';
      const search = cleanText(query.search, 120).toLowerCase();
      const page = Math.max(1, Number(query.page) || 1);
      const pageSize = Math.min(50, Math.max(1, Number(query.pageSize) || 20));
      const offset = (page - 1) * pageSize;

      const [mRes, statsRes, mentorsRes, sessionsRes, deptsRes] = await Promise.all([
        pool.query(
          `select m.id, m.title, m.team_id as "teamId", t.name as "teamName",
                  m.project_id as "projectId", coalesce(pv.proposal->>'title', p.title) as "projectTitle",
                  mn.full_name as "mentorName", s.department, s.label as "sessionLabel",
                  m.starts_at::text as "startsAt", m.ends_at::text as "endsAt",
                  m.mode, m.state, m.completion_description as "completionDescription",
                  (select count(*)::int from projexa.meeting_participants mp where mp.meeting_id = m.id and mp.removed_at is null) as "expectedCount",
                  (select count(*)::int from projexa.meeting_participants mp join projexa.meeting_attendance ma on ma.meeting_id = mp.meeting_id and ma.student_id = mp.student_id where mp.meeting_id = m.id and mp.removed_at is null and m.state = 'completed' and ma.status = 'present') as "presentCount",
                  (select count(*)::int from projexa.meeting_participants mp join projexa.meeting_attendance ma on ma.meeting_id = mp.meeting_id and ma.student_id = mp.student_id where mp.meeting_id = m.id and mp.removed_at is null and m.state = 'completed' and ma.status = 'absent') as "absentCount"
           from projexa.meetings m
           join projexa.teams t on t.id = m.team_id
           join projexa.academic_sessions s on s.id = m.session_id
           join projexa.profiles mn on mn.id = t.mentor_id
           left join projexa.projects p on p.id = m.project_id
           left join projexa.project_versions pv on pv.id = p.approved_version_id
           where ($1::uuid is null or t.mentor_id = $1)
             and ($2::uuid is null or m.session_id = $2)
             and ($3::text = '' or lower(trim(s.department)) = lower(trim($3)))
             and ($4::text = '' or m.state = $4)
             and ($5::text = '' or m.mode = $5)
             and ($6::text = '' or lower(m.title) like '%' || $6 || '%' or lower(t.name) like '%' || $6 || '%')
           order by m.starts_at desc`,
          [mentorId, sessionId, department, stateFilter, modeFilter, search],
        ),
        pool.query(
          `select
             (select count(*)::int from projexa.meetings) as "totalMeetings",
             (select count(*)::int from projexa.meetings where state = 'scheduled') as scheduled,
             (select count(*)::int from projexa.meetings where state = 'completed') as completed,
             (select count(*)::int from projexa.meetings where state = 'cancelled') as cancelled,
             (select count(*)::int from projexa.meetings where state = 'completed' and attendance_finalized_at is not null) as "attendanceFinalized",
             (select count(*)::int from projexa.meetings where state <> 'cancelled' and starts_at <= now() and exists(
               select 1 from projexa.meeting_participants mp
               left join projexa.meeting_attendance ma on ma.meeting_id = mp.meeting_id and ma.student_id = mp.student_id
               where mp.meeting_id = projexa.meetings.id and mp.removed_at is null and ma.status is null
             )) as "attendancePending",
             (select count(*)::int from projexa.meeting_requests where state = 'pending') as "pendingRequests",
             (select count(*)::int from projexa.attendance_correction_requests where state = 'pending') as "pendingCorrections",
             (select count(*)::int from projexa.attendance_inputs where eligible_record = true and status = 'present') as "totalPresent",
             (select count(*)::int from projexa.attendance_inputs where eligible_record = true and status = 'absent') as "totalAbsent"`,
        ),
        pool.query(`select id, full_name as "fullName" from projexa.profiles where role = 'mentor' and status = 'active' order by full_name asc`),
        pool.query(`select id, code, label, academic_year as "academicYear", semester, department, eligible_batches as "eligibleBatches", state::text as state, (state::text = 'active') as open from projexa.academic_sessions order by label asc`),
        pool.query(`select distinct department from projexa.academic_sessions order by department asc`),
      ]);

      const mIds = mRes.rows.map((r) => r.id);
      const adminVerifRes = mIds.length > 0
        ? await pool.query(
            `select mv.id, mv.meeting_id as "meetingId", mv.student_id as "studentId",
                    mv.description, mv.submitted_at::text as "submittedAt",
                    p.full_name as "studentName", ma.status as "attendanceStatus"
             from projexa.meeting_verifications mv
             join projexa.profiles p on p.id = mv.student_id
             left join projexa.meeting_attendance ma on ma.meeting_id = mv.meeting_id and ma.student_id = mv.student_id
             where mv.meeting_id = any($1::uuid[])
             order by mv.submitted_at asc`,
            [mIds],
          )
        : { rows: [] };

      const items = mRes.rows.map((r) => {
        const ist = formatIstParts(r.startsAt);
        const unrecordedCount = Math.max(0, r.expectedCount - r.presentCount - r.absentCount);
        const eligible = r.presentCount + r.absentCount;
        const attendancePending = r.state !== 'cancelled' && new Date(r.startsAt).getTime() <= Date.now() && unrecordedCount > 0;
        const hasDesc = Boolean(r.completionDescription && r.completionDescription.trim());
        const sums = adminVerifRes.rows.filter((v) => v.meetingId === r.id);
        const submittedPresent = sums.filter((v) => v.attendanceStatus === 'present').length;
        let verificationStatus = 'confirmed';
        if (r.state === 'cancelled') verificationStatus = 'cancelled';
        else if (r.state === 'scheduled') verificationStatus = 'confirmed';
        else if (!hasDesc) verificationStatus = 'legacy';
        else verificationStatus = submittedPresent >= r.presentCount ? 'verified' : 'awaiting_verification';

        return {
          ...r,
          dateIst: ist.dateIst,
          startTimeIst: ist.startTimeIst,
          unrecordedCount,
          attendancePending,
          teamAttendancePercent: calcPercent(r.presentCount, eligible),
          verificationStatus,
          verificationProgress: { submitted: submittedPresent, total: r.presentCount },
          completionDescription: r.completionDescription ?? null,
          studentSummaries: sums.map((v) => ({
            id: v.id,
            studentId: v.studentId,
            studentName: v.studentName,
            role: 'student',
            description: v.description,
            submittedAt: v.submittedAt,
            attendanceStatus: v.attendanceStatus === 'present' || v.attendanceStatus === 'absent' ? v.attendanceStatus : null,
          })),
        };
      });

      const statsRow = statsRes.rows[0];
      const totalEligible = (statsRow.totalPresent ?? 0) + (statsRow.totalAbsent ?? 0);

      return {
        stats: {
          ...statsRow,
          institutionAttendancePercent: calcPercent(statsRow.totalPresent ?? 0, totalEligible),
        },
        items: items.slice(offset, offset + pageSize),
        total: items.length,
        page,
        pageSize,
        hasNext: offset + pageSize < items.length,
        facets: {
          mentors: mentorsRes.rows,
          sessions: sessionsRes.rows,
          departments: deptsRes.rows.map((r) => r.department),
        },
      };
    },
  };
}
