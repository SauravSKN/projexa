import { createHash } from 'node:crypto';
import { percent } from './calculation.js';

export const CALCULATION_VERSION = 'progress-v1';
export const PROGRESS_WEIGHTS = Object.freeze({ task: 40, evidence: 40, attendance: 20 });

const PROVISIONAL_NOTICE =
  'Provisional 40/40/20 academic project progress (40% certified tasks, 40% verified evidence, 20% eligible attendance). Missing components remain N/A without weight redistribution. Not an official university grade or GPA.';

function roundScaled2(scaledInt, denomScaledInt) {
  if (denomScaledInt <= 0n) return null;
  return Number((scaledInt * 100n + denomScaledInt / 2n) / denomScaledInt) / 100;
}

function ownerShareFor(owners, studentId) {
  const row = Array.isArray(owners) ? owners.find((o) => o.id === studentId) : null;
  const share = row ? Number(row.share) : 0;
  if (!Number.isInteger(share) || share < 0 || share > 100) {
    throw new Error('Invalid task ownership share.');
  }
  return share;
}

/**
 * Computes authoritative Phase 03.9 progress for an individual student (when studentId is set)
 * or for an entire team workload (when studentId is null).
 *
 * Task & evidence points are summed in integer units scaled by 100 (points * share)
 * so fractional allocated points are exact until the final 2-decimal half-up presentation round.
 */
export function calculateAuthoritativeProgress({
  tasks = [],
  attendance = [],
  studentId = null,
  pending = {},
  calculatedAt = new Date().toISOString(),
}) {
  let taskPossibleScaled = 0;
  let taskEarnedScaled = 0;
  let evidencePossibleScaled = 0;
  let evidenceEarnedScaled = 0;
  let assignedTasks = 0;
  let certifiedTasks = 0;
  let overdueTasks = 0;
  let unresolvedReassignments = 0;
  const taskDetails = [];

  for (const task of tasks) {
    if (task.state === 'cancelled') continue;
    const points = Number(task.points);
    if (!Number.isSafeInteger(points) || points < 1) {
      throw new Error('Official task points must be a positive integer.');
    }

    const isCertified = task.state === 'completed' && Boolean(task.completionCertification);
    const activeOwners = isCertified
      ? (task.pinnedOwners ?? task.taskOwners ?? [])
      : (task.taskOwners ?? []);
    const eligibleContributors = new Set(
      Array.isArray(task.eligibleEvidenceContributors) ? task.eligibleEvidenceContributors : [],
    );

    if (studentId) {
      const share = ownerShareFor(activeOwners, studentId);
      if (share <= 0) continue;

      assignedTasks += 1;
      const allocScaled = points * share;
      taskPossibleScaled += allocScaled;
      evidencePossibleScaled += allocScaled;

      let earnedTask = 0;
      let earnedEv = 0;
      if (isCertified) {
        certifiedTasks += 1;
        earnedTask = allocScaled;
        taskEarnedScaled += allocScaled;
        if (eligibleContributors.has(studentId)) {
          earnedEv = allocScaled;
          evidenceEarnedScaled += allocScaled;
        }
      }

      if (task.overdue) overdueTasks += 1;
      if (task.needsReassignment) unresolvedReassignments += 1;

      taskDetails.push({
        taskId: task.id,
        title: task.title,
        state: task.state,
        points,
        contributionShare: share,
        allocatedPoints: allocScaled / 100,
        earnedTaskPoints: earnedTask / 100,
        earnedEvidencePoints: earnedEv / 100,
        certified: isCertified,
        evidenceEligible: earnedEv > 0,
        dueOn: task.dueOn ?? null,
        overdue: Boolean(task.overdue),
        needsReassignment: Boolean(task.needsReassignment),
      });
    } else {
      // Team workload: count each official task once
      assignedTasks += 1;
      const fullScaled = points * 100;
      taskPossibleScaled += fullScaled;
      evidencePossibleScaled += fullScaled;

      let earnedEvScaled = 0;
      if (isCertified) {
        certifiedTasks += 1;
        taskEarnedScaled += fullScaled;
        for (const owner of activeOwners) {
          const share = Number(owner.share) || 0;
          if (share > 0 && eligibleContributors.has(owner.id)) {
            earnedEvScaled += points * share;
          }
        }
        if (earnedEvScaled > fullScaled) {
          earnedEvScaled = fullScaled;
        }
        evidenceEarnedScaled += earnedEvScaled;
      }

      if (task.overdue) overdueTasks += 1;
      if (task.needsReassignment) unresolvedReassignments += 1;

      taskDetails.push({
        taskId: task.id,
        title: task.title,
        state: task.state,
        points,
        contributionShare: 100,
        allocatedPoints: points,
        earnedTaskPoints: isCertified ? points : 0,
        earnedEvidencePoints: earnedEvScaled / 100,
        certified: isCertified,
        evidenceEligible: earnedEvScaled > 0,
        dueOn: task.dueOn ?? null,
        overdue: Boolean(task.overdue),
        needsReassignment: Boolean(task.needsReassignment),
      });
    }
  }

  let presentMeetings = 0;
  let absentMeetings = 0;
  let unrecordedMeetings = 0;
  let pendingCorrections = 0;

  for (const row of attendance) {
    if (studentId && row.student_id !== studentId) continue;
    if (row.has_pending_correction) pendingCorrections += 1;
    if (row.eligible_record) {
      if (row.status === 'present') presentMeetings += 1;
      else if (row.status === 'absent') absentMeetings += 1;
    } else if (row.meeting_state === 'completed' && row.status === 'unrecorded') {
      unrecordedMeetings += 1;
    }
  }

  const attendancePossible = presentMeetings + absentMeetings;

  const taskPercent = taskPossibleScaled > 0 ? percent(taskEarnedScaled, taskPossibleScaled) : null;
  const evidencePercent = evidencePossibleScaled > 0 ? percent(evidenceEarnedScaled, evidencePossibleScaled) : null;
  const attendancePercent = attendancePossible > 0 ? percent(presentMeetings, attendancePossible) : null;

  const rawComponents = [
    {
      key: 'task',
      weight: PROGRESS_WEIGHTS.task,
      earnedScaled: taskEarnedScaled,
      possibleScaled: taskPossibleScaled,
      earned: taskEarnedScaled / 100,
      possible: taskPossibleScaled / 100,
      percent: taskPercent,
    },
    {
      key: 'evidence',
      weight: PROGRESS_WEIGHTS.evidence,
      earnedScaled: evidenceEarnedScaled,
      possibleScaled: evidencePossibleScaled,
      earned: evidenceEarnedScaled / 100,
      possible: evidencePossibleScaled / 100,
      percent: evidencePercent,
    },
    {
      key: 'attendance',
      weight: PROGRESS_WEIGHTS.attendance,
      earnedScaled: presentMeetings,
      possibleScaled: attendancePossible,
      earned: presentMeetings,
      possible: attendancePossible,
      percent: attendancePercent,
    },
  ];

  let weightedNum = 0n;
  let weightedDen = 1n;
  let assessableWeight = 0;
  const missingComponents = [];
  const components = {};

  for (const c of rawComponents) {
    const available = c.percent !== null;
    let weightedEarned = null;
    if (available) {
      const e = BigInt(c.earnedScaled);
      const d = BigInt(c.possibleScaled);
      const w = BigInt(c.weight);
      weightedNum = weightedNum * d + w * e * weightedDen;
      weightedDen *= d;
      assessableWeight += c.weight;
      weightedEarned = roundScaled2(w * e, d);
    } else {
      missingComponents.push(c.key);
    }
    components[c.key] = {
      earned: c.earned,
      possible: c.possible,
      percent: c.percent,
      weight: c.weight,
      weightedEarned,
      available,
    };
  }

  const earnedAvailablePoints = assessableWeight > 0 ? roundScaled2(weightedNum, weightedDen) : 0;
  const calculationState =
    assessableWeight === 100 ? 'complete' : assessableWeight > 0 ? 'provisional' : 'unavailable';
  const overallPercent = calculationState === 'complete' ? earnedAvailablePoints : null;

  return {
    calculationVersion: CALCULATION_VERSION,
    calculatedAt,
    overallPercent,
    calculationState,
    earnedAvailablePoints,
    assessableWeight,
    missingComponents,
    components,
    counts: {
      assignedTasks,
      certifiedTasks,
      unapprovedProposals: pending.unapprovedProposals ?? 0,
      pendingTaskReviews: pending.pendingTaskReviews ?? 0,
      overdueTasks,
      unresolvedReassignments,
      pendingEvidence: pending.pendingEvidence ?? 0,
      reverificationEvidence: pending.reverificationEvidence ?? 0,
      presentMeetings,
      absentMeetings,
      unrecordedMeetings,
      pendingCorrections,
    },
    provisionalNotice: PROVISIONAL_NOTICE,
    _taskDetails: taskDetails,
  };
}

export function buildProgressFingerprint(result) {
  const canonical = {
    v: result.calculationVersion,
    overall: result.overallPercent,
    earned: result.earnedAvailablePoints,
    weight: result.assessableWeight,
    state: result.calculationState,
    task: [result.components.task.earned, result.components.task.possible],
    evidence: [result.components.evidence.earned, result.components.evidence.possible],
    attendance: [result.components.attendance.earned, result.components.attendance.possible],
  };
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}
