// Authoritative, deterministic PROJEXA provisional progress calculation.
// Reused and adapted from D:\projexa-phase17\server\src\modules\progress\calculation.js.
//
// All ratios are computed with integer arithmetic so the result does not depend
// on floating-point order. Percentages are rounded once, at this boundary, to
// two decimal places using half-up rounding.

const componentKeys = ['task', 'evidence', 'attendance'];

export const PROVISIONAL_POLICY = {
  weights: { task: 40, evidence: 40, attendance: 20 },
  excludeExcused: true,
};

const integer = (value, label) => {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error(`${label} must be a non-negative integer.`);
  return BigInt(value);
};

// 100 * numerator / denominator, rounded half-up to two decimals.
export const percent = (numerator, denominator) => {
  const n = integer(numerator, 'Percent numerator');
  const d = integer(denominator, 'Percent denominator');
  if (d === 0n) return null;
  return Number((n * 10000n + d / 2n) / d) / 100;
};

export const ratio = (earned, possible, { missing = 0, eligible = possible } = {}) => {
  const e = integer(earned, 'Ratio numerator');
  const p = integer(possible, 'Ratio denominator');
  const m = integer(missing, 'Ratio missing count');
  const t = integer(eligible, 'Ratio eligible count');
  if (e > p) throw new Error('Progress numerator exceeds its denominator.');
  if (t !== p + m) throw new Error('Eligible opportunities must equal recorded plus missing records.');
  const status = p === 0n ? (m > 0n ? 'incomplete' : 'unavailable') : m > 0n ? 'incomplete' : 'available';
  return {
    earned: Number(e),
    possible: Number(p),
    missing: Number(m),
    eligible: Number(t),
    status,
    complete: status === 'available',
    percent: p > 0n ? percent(Number(e), Number(p)) : null,
  };
};

// Unavailable components are never treated as zero and weights are never redistributed.
export function weighted(components, weights) {
  let numerator = 0n;
  let denominator = 1n;
  let coveredWeight = 0;
  let incomplete = false;
  const breakdown = {};

  for (const key of componentKeys) {
    const component = components[key];
    const weight = weights[key];
    if (!Number.isInteger(weight) || weight < 0 || weight > 100) throw new Error('Progress weight is invalid.');
    const available = component.percent !== null;
    if (weight && available) {
      const d = BigInt(component.possible);
      if (d === 0n) throw new Error('A scored component has a zero denominator.');
      numerator = numerator * d + BigInt(weight) * BigInt(component.earned) * denominator;
      denominator *= d;
      coveredWeight += weight;
      if (!component.complete) incomplete = true;
    }
    breakdown[key] = {
      ...component,
      weight,
      contribution: weight === 0 ? 0 : available ? percent(component.earned * weight, component.possible * 100) : null,
    };
  }

  const sum = Number((numerator * 100n + denominator / 2n) / denominator) / 100;
  const overall = coveredWeight === 100 ? sum : null;
  return {
    components: breakdown,
    overall,
    partial: coveredWeight > 0 && coveredWeight < 100 ? sum : null,
    coveredWeight,
    status: coveredWeight === 100 ? (incomplete ? 'incomplete' : 'complete') : coveredWeight ? 'partial' : 'unavailable',
    provisional: true,
  };
}

export const allocatedPoints = (points, share) => points * share;

const shareFor = (owners, studentId) => {
  const share = owners?.find((owner) => owner.id === studentId)?.share ?? 0;
  if (!Number.isInteger(share) || share < 0 || share > 100) throw new Error('A certified ownership share is invalid.');
  return share;
};

export function score(tasks, attendance, policy = PROVISIONAL_POLICY, studentId = null) {
  if (!policy?.weights) throw new Error('A progress policy is required.');
  const totalWeight = componentKeys.reduce((sum, key) => sum + policy.weights[key], 0);
  if (totalWeight !== 100) throw new Error('Progress weights must total exactly 100.');

  let taskPoints = 0;
  let taskCompleted = 0;
  let evidencePoints = 0;
  let evidenceVerified = 0;
  let taskCount = 0;
  let taskCompletedCount = 0;
  let evidenceCount = 0;
  let evidenceVerifiedCount = 0;

  for (const task of tasks) {
    const points = task.points;
    if (!Number.isSafeInteger(points) || points < 1 || points > 10000) {
      throw new Error('Certified task points are invalid.');
    }
    const taskShare = studentId ? shareFor(task.taskOwners ?? task.owners, studentId) : 100;
    const evidenceShare = studentId ? shareFor(task.evidenceOwners ?? task.owners, studentId) : 100;
    const taskAllocation = allocatedPoints(points, taskShare);
    taskPoints += taskAllocation;
    taskCount += 1;
    if (task.state === 'completed') {
      taskCompleted += taskAllocation;
      taskCompletedCount += 1;
    }
    if (task.requiresEvidence) {
      const evidenceAllocation = allocatedPoints(points, evidenceShare);
      evidencePoints += evidenceAllocation;
      evidenceCount += 1;
      if (task.eligible) {
        evidenceVerified += evidenceAllocation;
        evidenceVerifiedCount += 1;
      }
    }
  }

  let present = 0;
  let absent = 0;
  let excused = 0;
  let notRecorded = 0;
  let pendingCorrections = 0;

  for (const item of attendance) {
    if (studentId && item.student_id !== studentId) continue;
    if (item.has_pending_correction) pendingCorrections += 1;
    if (item.status === 'excused') {
      excused += 1;
      continue;
    }
    if (item.status === 'present') present += 1;
    else if (item.status === 'absent') absent += 1;
    else if (item.status === 'not_recorded') notRecorded += 1;
    else throw new Error('An attendance record has an unknown status.');
  }

  const includedExcused = policy.excludeExcused ? 0 : excused;
  const recorded = present + absent + includedExcused;
  const eligible = recorded + notRecorded;

  const components = {
    task: ratio(taskCompleted, taskPoints),
    evidence: ratio(evidenceVerified, evidencePoints),
    attendance: ratio(present, recorded, { missing: notRecorded, eligible }),
  };
  const combined = weighted(components, policy.weights);

  const normalized = Object.fromEntries(
    componentKeys.map((key) => {
      const component = combined.components[key];
      return [
        key,
        key === 'attendance'
          ? component
          : { ...component, earned: component.earned / 100, possible: component.possible / 100 },
      ];
    }),
  );

  return {
    ...combined,
    components: normalized,
    outstanding: (taskPoints - taskCompleted) / 100,
    pendingCorrections,
    excused,
    counts: {
      task: { total: taskCount, completed: taskCompletedCount, points: taskPoints / 100, completedPoints: taskCompleted / 100 },
      evidence: {
        required: evidenceCount,
        verified: evidenceVerifiedCount,
        points: evidencePoints / 100,
        verifiedPoints: evidenceVerified / 100,
      },
      attendance: {
        present,
        absent,
        excused,
        includedExcused,
        notRecorded,
        eligible,
        recorded,
        completeness: eligible > 0 ? percent(recorded, eligible) : null,
      },
    },
  };
}
