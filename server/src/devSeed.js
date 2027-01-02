import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { hashLocalPassword } from './infrastructure/supabase.js';

const DEV_ACCOUNTS = [
  {
    key: 'admin',
    email: 'admin@projexa.local',
    fullName: 'Dr. Arvind Kulkarni',
    role: 'admin',
    password: 'AdminDev!2026#Change',
  },
  {
    key: 'mentor1',
    email: 'mentor1@projexa.local',
    fullName: 'Prof. Meera Nair',
    role: 'mentor',
    password: 'MentorDev!2026#Change',
  },
  {
    key: 'mentor2',
    email: 'mentor2@projexa.local',
    fullName: 'Prof. Rohan Deshmukh',
    role: 'mentor',
    password: 'MentorDev!2026#Change',
  },
  {
    key: 'student1',
    email: 'student1@projexa.local',
    fullName: 'Aarav Sharma',
    role: 'student',
    enrollment: 'CS2026001',
    department: 'Computer Science',
    batch: '2026-A',
    password: 'StudentDev!2026#Change',
  },
  {
    key: 'student2',
    email: 'student2@projexa.local',
    fullName: 'Ananya Verma',
    role: 'student',
    enrollment: 'CS2026002',
    department: 'Computer Science',
    batch: '2026-A',
    password: 'StudentDev!2026#Change',
  },
  {
    key: 'student3',
    email: 'student3@projexa.local',
    fullName: 'Kabir Patel',
    role: 'student',
    enrollment: 'CS2026003',
    department: 'Computer Science',
    batch: '2026-A',
    password: 'StudentDev!2026#Change',
  },
  {
    key: 'student4',
    email: 'student4@projexa.local',
    fullName: 'Diya Iyer',
    role: 'student',
    enrollment: 'CS2026004',
    department: 'Computer Science',
    batch: '2026-A',
    password: 'StudentDev!2026#Change',
  },
];

export async function ensureDevSeed(pool, credentialsFilePath = null) {
  const existing = await pool.query(`select count(*)::int as n from projexa.profiles`);
  if ((existing.rows[0]?.n ?? 0) > 0) {
    return { seeded: false, count: existing.rows[0].n };
  }

  const sessionId = randomUUID();
  await pool.query(
    `insert into projexa.academic_sessions(
       id, code, label, academic_year, semester, department, eligible_batches, state, starts_on, ends_on
     ) values ($1, 'CS-2026-S1', 'B.Tech CS Sem 7 (2026)', '2026-27', '7', 'Computer Science', array['2026-A', '2026-B'], 'active', '2026-07-01', '2027-06-30')`,
    [sessionId],
  );

  for (const account of DEV_ACCOUNTS) {
    const id = randomUUID();
    await pool.query(
      `insert into projexa.profiles(id, email, full_name, role, status, must_change_password)
       values($1, $2, $3, $4, 'active', false)`,
      [id, account.email, account.fullName, account.role],
    );
    await pool.query(
      `insert into projexa.local_credentials(profile_id, password_hash) values($1, $2)`,
      [id, hashLocalPassword(account.password)],
    );
    if (account.role === 'student') {
      const roll = `26CS${account.enrollment.slice(-3)}`;
      await pool.query(
        `insert into projexa.student_academics(profile_id, enrollment, roll_number, department, academic_session_id, semester, batch, division)
         values($1, $2, $3, $4, $5, '7', $6, 'A')`,
        [id, account.enrollment, roll, account.department, sessionId, account.batch],
      );
    }
  }

  if (credentialsFilePath) {
    await fs.mkdir(path.dirname(credentialsFilePath), { recursive: true });
    await fs.writeFile(
      credentialsFilePath,
      JSON.stringify(
        DEV_ACCOUNTS.map(({ key, email, role, fullName, password }) => ({
          key,
          role,
          fullName,
          email,
          password,
        })),
        null,
        2,
      ),
      'utf8',
    );
  }

  return { seeded: true, count: DEV_ACCOUNTS.length };
}
