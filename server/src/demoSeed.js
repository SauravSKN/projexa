import { createHash, createHmac } from 'node:crypto';
import { hashLocalPassword } from './infrastructure/supabase.js';
import { createProgressService } from './modules/progress/progressService.js';

const DEMO_PASSWORD = 'StudentDev!2026#Change';
const PNG_BYTES = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137]);
const PDF_BYTES = Buffer.from('%PDF-1.4\n% PROJEXA Demo Deliverable\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF\n');

function deterministicUuid(key) {
  const hex = createHmac('sha256', 'projexa-demo-seed-v1').update(key).digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-a${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function daysFromToday(offsetDays) {
  const d = new Date(Date.now() + offsetDays * 86_400_000);
  return d.toISOString().slice(0, 10);
}

function istTimestamp(offsetDays, hour = 10, minute = 0) {
  const dateStr = daysFromToday(offsetDays);
  const hh = String(hour).padStart(2, '0');
  const mm = String(minute).padStart(2, '0');
  return new Date(`${dateStr}T${hh}:${mm}:00+05:30`).toISOString();
}

const DEMO_STUDENTS = [
  // Team Nexus (4 members)
  { email: 'demo.nexus1@projexa.local', fullName: 'Riya Kulkarni', enrollment: 'CS2026101', roll: '26CS101', batch: '2026-A', skills: ['React', 'TypeScript', 'Figma'], languages: ['TypeScript', 'Python'], interests: ['UI/UX', 'EdTech'], prefs: ['Frontend Development', 'UI/UX Design'] },
  { email: 'demo.nexus2@projexa.local', fullName: 'Arjun Mehta', enrollment: 'CS2026102', roll: '26CS102', batch: '2026-A', skills: ['Node.js', 'PostgreSQL', 'Docker'], languages: ['JavaScript', 'SQL'], interests: ['Backend', 'APIs'], prefs: ['Backend Development', 'Database Design'] },
  { email: 'demo.nexus3@projexa.local', fullName: 'Sneha Nair', enrollment: 'CS2026103', roll: '26CS103', batch: '2026-A', skills: ['Playwright', 'Jest', 'SQL'], languages: ['JavaScript', 'Python'], interests: ['QA', 'Automation'], prefs: ['Testing & QA', 'Documentation'] },
  { email: 'demo.nexus4@projexa.local', fullName: 'Vikram Joshi', enrollment: 'CS2026104', roll: '26CS104', batch: '2026-A', skills: ['Express', 'Redis', 'Linux'], languages: ['JavaScript', 'Go'], interests: ['Systems', 'Security'], prefs: ['Backend Development', 'DevOps'] },
  // Team Innovators (4 members)
  { email: 'demo.innov1@projexa.local', fullName: 'Ishaan Gupta', enrollment: 'CS2026201', roll: '26CS201', batch: '2026-B', skills: ['React', 'Tailwind', 'Vite'], languages: ['TypeScript', 'Java'], interests: ['Web Apps'], prefs: ['Frontend Development'] },
  { email: 'demo.innov2@projexa.local', fullName: 'Meera Krishnan', enrollment: 'CS2026202', roll: '26CS202', batch: '2026-B', skills: ['PostgreSQL', 'Node.js'], languages: ['JavaScript', 'SQL'], interests: ['Databases'], prefs: ['Database Design', 'Backend Development'] },
  { email: 'demo.innov3@projexa.local', fullName: 'Devansh Rao', enrollment: 'CS2026203', roll: '26CS203', batch: '2026-B', skills: ['Technical Writing', 'Testing'], languages: ['Python', 'SQL'], interests: ['Documentation'], prefs: ['Documentation', 'Testing & QA'] },
  { email: 'demo.innov4@projexa.local', fullName: 'Tanya Sen', enrollment: 'CS2026204', roll: '26CS204', batch: '2026-B', skills: ['CSS', 'Accessibility'], languages: ['TypeScript'], interests: ['Design Systems'], prefs: ['UI/UX Design'] },
  // Unassigned student for empty/pending scenarios
  { email: 'demo.unassigned@projexa.local', fullName: 'Nikhil Bansal', enrollment: 'CS2026301', roll: '26CS301', batch: '2026-B', skills: ['Python', 'SQL'], languages: ['Python'], interests: ['Data Engineering'], prefs: ['Backend Development'] },
];

export async function runDemoSeed(pool, storage) {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Refusing to run development demo seed when NODE_ENV=production.');
  }

  const sessRes = await pool.query(`select id from projexa.academic_sessions where state::text = 'active' order by created_at asc limit 1`);
  const sessionId = sessRes.rows[0]?.id;
  if (!sessionId) {
    throw new Error('No active academic session found. Run base migrations and ensureDevSeed first.');
  }

  const byEmail = new Map();
  const profRes = await pool.query(`select id, email, full_name, role from projexa.profiles`);
  for (const r of profRes.rows) byEmail.set(r.email, r);

  const admin = byEmail.get('admin@projexa.local');
  const mentor1 = byEmail.get('mentor1@projexa.local');
  const mentor2 = byEmail.get('mentor2@projexa.local');
  if (!admin || !mentor1 || !mentor2) {
    throw new Error('Base dev accounts (admin, mentor1, mentor2) missing. Run ensureDevSeed first.');
  }

  // Ensure demo students exist idempotently without modifying existing accounts
  for (const st of DEMO_STUDENTS) {
    if (!byEmail.has(st.email)) {
      const id = deterministicUuid(`profile:${st.email}`);
      await pool.query(
        `insert into projexa.profiles(id, email, full_name, role, status, must_change_password)
         values($1, $2, $3, 'student', 'active', false)
         on conflict (email) do nothing`,
        [id, st.email, st.fullName],
      );
      const inserted = (await pool.query(`select id, email, full_name, role from projexa.profiles where email = $1`, [st.email])).rows[0];
      byEmail.set(st.email, inserted);
      await pool.query(
        `insert into projexa.local_credentials(profile_id, password_hash) values($1, $2) on conflict (profile_id) do nothing`,
        [inserted.id, hashLocalPassword(DEMO_PASSWORD)],
      );
      await pool.query(
        `insert into projexa.student_academics(profile_id, enrollment, roll_number, department, academic_session_id, semester, batch)
         values($1, $2, $3, 'Computer Science', $4, '7', $5)
         on conflict (profile_id) do nothing`,
        [inserted.id, st.enrollment, st.roll, sessionId, st.batch],
      );
    }
    const u = byEmail.get(st.email);
    await pool.query(
      `insert into projexa.student_profiles(
         student_id, technical_skills, programming_languages, interests, leadership_preference
       )
       values($1, $2::text[], $3::text[], $4, 'either')
       on conflict (student_id) do nothing`,
      [u.id, st.skills, st.languages, st.interests.join(', ')],
    );
  }

  // Also ensure student1..student4 have rich profiles if not yet filled
  const baseProfiles = [
    { email: 'student1@projexa.local', skills: ['Node.js', 'PostgreSQL', 'TypeScript'], langs: ['TypeScript', 'SQL'], interests: ['Architecture', 'Distributed Systems'], prefs: ['Backend Development', 'Database Design'] },
    { email: 'student2@projexa.local', skills: ['React', 'Tailwind CSS', 'Accessibility'], langs: ['TypeScript', 'HTML/CSS'], interests: ['Product Design', 'Frontend'], prefs: ['Frontend Development', 'UI/UX Design'] },
    { email: 'student3@projexa.local', skills: ['Express', 'REST APIs', 'Testing'], langs: ['JavaScript', 'Python'], interests: ['API Security', 'Testing'], prefs: ['Backend Development', 'Testing & QA'] },
    { email: 'student4@projexa.local', skills: ['Documentation', 'SQL', 'QA'], langs: ['Python', 'SQL'], interests: ['Technical Writing'], prefs: ['Documentation', 'Testing & QA'] },
  ];
  for (const bp of baseProfiles) {
    const u = byEmail.get(bp.email);
    if (!u) continue;
    await pool.query(
      `insert into projexa.student_profiles(
         student_id, technical_skills, programming_languages, interests, leadership_preference
       )
       values($1, $2::text[], $3::text[], $4, 'either')
       on conflict (student_id) do nothing`,
      [u.id, bp.skills, bp.langs, bp.interests.join(', ')],
    );
  }

  // Check if student1..student4 are already on any active team so we never move them out of user-created teams
  const s1To4 = ['student1@projexa.local', 'student2@projexa.local', 'student3@projexa.local', 'student4@projexa.local'].map((e) => byEmail.get(e));
  const existingTeamAlpha = (await pool.query(`select id from projexa.teams where name = 'Team Alpha' limit 1`)).rows[0];
  let alphaMembers = s1To4;
  if (!existingTeamAlpha) {
    const busyCheck = await pool.query(
      `select 1 from projexa.team_memberships where student_id = any($1::uuid[]) and ended_at is null limit 1`,
      [s1To4.map((s) => s.id)],
    );
    if (busyCheck.rows.length > 0) {
      // Fallback: create dedicated alpha demo accounts so existing user-created teams remain untouched
      alphaMembers = [];
      for (let i = 1; i <= 4; i++) {
        const email = `demo.alpha${i}@projexa.local`;
        const id = deterministicUuid(`profile:${email}`);
        await pool.query(
          `insert into projexa.profiles(id, email, full_name, role, status, must_change_password)
           values($1, $2, $3, 'student', 'active', false) on conflict (email) do nothing`,
          [id, email, `Alpha Demo ${i}`],
        );
        const row = (await pool.query(`select id, email, full_name, role from projexa.profiles where email = $1`, [email])).rows[0];
        await pool.query(`insert into projexa.local_credentials(profile_id, password_hash) values($1, $2) on conflict (profile_id) do nothing`, [row.id, hashLocalPassword(DEMO_PASSWORD)]);
        await pool.query(`insert into projexa.student_academics(profile_id, enrollment, roll_number, department, academic_session_id, semester, batch) values($1, $2, $3, 'Computer Science', $4, '7', '2026-A') on conflict (profile_id) do nothing`, [row.id, `CS202690${i}`, `26CS90${i}`, sessionId]);
        alphaMembers.push(row);
      }
    }
  }

  const teamConfigs = [
    {
      key: 'alpha',
      name: 'Team Alpha',
      groupNumber: 'G-101',
      mentor: mentor1,
      projectTitle: 'Academic Project Management System',
      domain: 'EdTech & Academic Governance',
      members: alphaMembers,
      stageProfile: 'advanced',
    },
    {
      key: 'nexus',
      name: 'Team Nexus',
      groupNumber: 'G-102',
      mentor: mentor1,
      projectTitle: 'Smart Library Management System',
      domain: 'Campus Automation',
      members: ['demo.nexus1@projexa.local', 'demo.nexus2@projexa.local', 'demo.nexus3@projexa.local', 'demo.nexus4@projexa.local'].map((e) => byEmail.get(e)),
      stageProfile: 'intermediate',
    },
    {
      key: 'innovators',
      name: 'Team Innovators',
      groupNumber: 'G-103',
      mentor: mentor2,
      projectTitle: 'Campus Placement Portal',
      domain: 'Career & Recruitment Systems',
      members: ['demo.innov1@projexa.local', 'demo.innov2@projexa.local', 'demo.innov3@projexa.local', 'demo.innov4@projexa.local'].map((e) => byEmail.get(e)),
      stageProfile: 'early',
    },
  ];

  // Store lightweight sample files once
  const pngKey = 'demo/sample-architecture.png';
  const pdfKey = 'demo/sample-report.pdf';
  await storage.put(pngKey, PNG_BYTES);
  await storage.put(pdfKey, PDF_BYTES);
  const pngSha = createHash('sha256').update(PNG_BYTES).digest('hex');
  const pdfSha = createHash('sha256').update(PDF_BYTES).digest('hex');

  const progressService = createProgressService(pool);

  for (const cfg of teamConfigs) {
    const client = await pool.connect();
    let resolvedTeamId = deterministicUuid(`team:${cfg.key}`);
    try {
      await client.query('begin');
      const existingTeam = (await client.query(`select id from projexa.teams where name = $1`, [cfg.name])).rows[0];
      if (existingTeam) resolvedTeamId = existingTeam.id;
      const leader = cfg.members[0];

      if (!existingTeam) {
        await client.query(
          `insert into projexa.teams(id, session_id, name, group_number, state, mentor_id, leader_id, finalized_at)
           values($1, $2, $3, $4, 'approved', $5, $6, now() - interval '20 days')`,
          [resolvedTeamId, sessionId, cfg.name, cfg.groupNumber, cfg.mentor.id, leader.id],
        );
      }
      const memCount = (await client.query(`select count(*)::int as n from projexa.team_memberships where team_id = $1 and ended_at is null`, [resolvedTeamId])).rows[0].n;
      if (memCount === 0) {
        for (let i = 0; i < cfg.members.length; i++) {
          const m = cfg.members[i];
          const invId = deterministicUuid(`inv:${cfg.key}:${m.email}`);
          const resp = i === 0 ? ['Backend Development', 'Team Coordination'] : i === 1 ? ['Frontend Development', 'UI/UX Design'] : i === 2 ? ['Backend Development', 'Testing & QA'] : ['Documentation', 'Database Design'];
          await client.query(
            `insert into projexa.team_invitations(id, team_id, session_id, student_id, inviter_id, state, leadership_willingness, preferred_responsibilities, assigned_responsibilities, decided_at)
             values($1, $2, $3, $4, $5, 'accepted', $6, $7::text[], $8::jsonb, now() - interval '21 days')
             on conflict do nothing`,
            [invId, resolvedTeamId, sessionId, m.id, cfg.mentor.id, i === 0 ? 'yes' : 'no', resp, JSON.stringify(resp)],
          );
          await client.query(
            `insert into projexa.team_memberships(id, team_id, session_id, student_id, slot, responsibilities, joined_at)
             values($1, $2, $3, $4, $5, $6::jsonb, now() - interval '20 days')
             on conflict do nothing`,
            [deterministicUuid(`mem:${cfg.key}:${m.email}`), resolvedTeamId, sessionId, m.id, i + 1, JSON.stringify(resp)],
          );
        }
      }

    // Project + approved version (also repairs partial draft demo projects)
    const projId = deterministicUuid(`project:${cfg.key}`);
    const existingProj = (await client.query(`select id, state, approved_version_id from projexa.projects where team_id = $1`, [resolvedTeamId])).rows[0];
    const resolvedProjId = existingProj?.id ?? projId;
    const proposalBody = {
      title: cfg.projectTitle,
      domain: cfg.domain,
      abstract: `${cfg.projectTitle} designed for institutional academic workflows.`,
      problem: `Manual workflows slow down ${cfg.projectTitle.toLowerCase()} tracking.`,
      objectives: 'Deliver role-scoped dashboards, reliable storage, and automated tracking.',
      solution: 'React, TypeScript, Node.js, and PostgreSQL architecture.',
      technology: 'React, TypeScript, Node.js, PostgreSQL',
      scope: 'Semester 7 Academic Project',
      outcomes: 'Production-ready academic web platform.',
    };
    const verId = existingProj?.approved_version_id ?? deterministicUuid(`proj-ver:${cfg.key}:1`);
    if (!existingProj) {
      await client.query(
        `insert into projexa.projects(id, team_id, title, state, created_by, project_code)
         values($1, $2, $3, 'draft', $4, $5)
         on conflict (id) do nothing`,
        [resolvedProjId, resolvedTeamId, cfg.projectTitle, leader.id, `PRJ-${cfg.groupNumber}`],
      );
    }
    if (!existingProj || existingProj.state !== 'approved' || !existingProj.approved_version_id) {
      await client.query(
        `insert into projexa.project_versions(id, project_id, number, proposal, group_number, team_context, submitted_by, submitted_at)
         values($1, $2, 1, $3::jsonb, $4, '{}'::jsonb, $5, now() - interval '18 days')
         on conflict do nothing`,
        [verId, resolvedProjId, JSON.stringify(proposalBody), cfg.groupNumber, leader.id],
      );
      await client.query(
        `insert into projexa.project_reviews(version_id, reviewer_id, decision, feedback, reviewed_at)
         values($1, $2, 'approved', 'Well-scoped proposal approved for execution.', now() - interval '17 days')
         on conflict (version_id) do nothing`,
        [verId, cfg.mentor.id],
      );
      await client.query(
        `update projexa.projects set state = 'approved', approved_version_id = $2, updated_at = now() - interval '17 days' where id = $1`,
        [resolvedProjId, verId],
      );
    }
    // Pending modification for Team Alpha
    if (cfg.key === 'alpha') {
      const modId = deterministicUuid(`proj-mod:${cfg.key}:1`);
      await client.query(
        `insert into projexa.project_modifications(
           id, project_id, base_version_id, opened_by, reason, state, revision, proposed_proposal, changed_fields, submitted_by, submitted_at
         )
         values($1, $2, $3, $4, 'Add automated CSV export support for mentor reports.', 'awaiting_review', 2, $5::jsonb, array['scope'], $4, now() - interval '2 days')
         on conflict (id) do nothing`,
        [modId, resolvedProjId, verId, leader.id, JSON.stringify({ ...proposalBody, scope: 'Semester 7 + CSV Exports' })],
      );
      await client.query(
        `update projexa.projects set open_modification_id = $2 where id = $1 and open_modification_id is null`,
        [resolvedProjId, modId],
      );
    }

    // Seed official tasks (8 per team = 24 total) idempotently per item
    const taskIds = [];
    {
      const [m1, m2, m3, m4] = cfg.members;
      const taskSpecs = [
        { slug: 'req', title: 'Requirement analysis', points: 20, priority: 'high', dueOffset: -10, owners: [{ id: m1.id, share: 50 }, { id: m4.id, share: 50 }], state: 'completed', hasVerifiedEv: true },
        { slug: 'schema', title: 'Database schema design', points: 30, priority: 'high', dueOffset: -6, owners: [{ id: m1.id, share: 60 }, { id: m3.id, share: 40 }], state: cfg.stageProfile === 'early' ? 'in_progress' : 'completed', hasVerifiedEv: cfg.stageProfile !== 'early' },
        { slug: 'auth', title: 'Login and authentication', points: 25, priority: 'high', dueOffset: -4, owners: [{ id: m3.id, share: 100 }], state: cfg.stageProfile === 'advanced' ? 'completed' : 'in_review', hasVerifiedEv: cfg.stageProfile === 'advanced' },
        { slug: 'ui', title: 'Dashboard UI design', points: 25, priority: 'normal', dueOffset: -2, owners: [{ id: m2.id, share: 100 }], state: cfg.stageProfile === 'advanced' ? 'completed' : 'in_progress', hasVerifiedEv: false },
        { slug: 'api', title: 'API development', points: 30, priority: 'high', dueOffset: 4, owners: [{ id: m1.id, share: 50 }, { id: m3.id, share: 50 }], state: cfg.stageProfile === 'advanced' ? 'completed' : 'todo', hasVerifiedEv: cfg.stageProfile === 'advanced' },
        { slug: 'fe', title: 'Frontend integration', points: 25, priority: 'normal', dueOffset: 7, owners: [{ id: m2.id, share: 70 }, { id: m4.id, share: 30 }], state: 'in_progress', hasVerifiedEv: false },
        { slug: 'test', title: 'Testing and debugging', points: 20, priority: 'normal', dueOffset: -1, owners: [{ id: m3.id, share: 60 }, { id: m4.id, share: 40 }], state: 'todo', hasVerifiedEv: false }, // Overdue unfinished task
        { slug: 'doc', title: 'Project documentation', points: 15, priority: 'low', dueOffset: 12, owners: [{ id: m4.id, share: 100 }], state: cfg.stageProfile === 'early' ? 'cancelled' : 'todo', hasVerifiedEv: false },
      ];

      for (let idx = 0; idx < taskSpecs.length; idx++) {
        const sp = taskSpecs[idx];
        const tId = deterministicUuid(`task:${cfg.key}:${sp.slug}`);
        const vId = deterministicUuid(`task-ver:${cfg.key}:${sp.slug}`);
        taskIds.push({ id: tId, slug: sp.slug, state: sp.state, owners: sp.owners, hasVerifiedEv: sp.hasVerifiedEv });

        const body = {
          title: sp.title,
          description: `${sp.title} for ${cfg.projectTitle}.`,
          outcome: `Verified ${sp.title.toLowerCase()} deliverable.`,
          effort: '8 hours',
          deliverables: 'Source code, schema, and documentation',
          evidence: 'Code PR and test report',
          priority: sp.priority,
          start: daysFromToday(-15),
          due: daysFromToday(sp.dueOffset),
          points: sp.points,
          owners: sp.owners,
          dependencies: [],
        };

        await client.query(
          `insert into projexa.task_proposals(id, project_id, state, revision, draft, author)
           values($1, $2, 'certified', 2, $3::jsonb, $4)
           on conflict (id) do nothing`,
          [tId, resolvedProjId, JSON.stringify(body), m1.id],
        );
        await client.query(
          `insert into projexa.task_versions(id, proposal_id, revision, body, actor)
           values($1, $2, 1, $3::jsonb, $4)
           on conflict (id) do nothing`,
          [vId, tId, JSON.stringify(body), m1.id],
        );
        await client.query(
          `insert into projexa.task_decisions(version_id, actor, decision, reason, certified)
           values($1, $2, 'certified', 'Approved for sprint execution.', $3::jsonb)
           on conflict (version_id) do nothing`,
          [vId, cfg.mentor.id, JSON.stringify(body)],
        );
        await client.query(
          `insert into projexa.official_tasks(
             id, project_id, certification, state, position, title, due_on, points,
             requires_evidence, task_owners, evidence_owners, origin, originator_id,
             cancel_reason, cancelled_by, cancelled_at
           )
           values($1, $2, $3, $4, $5, $6, $7::date, $8, true, $9::jsonb, $9::jsonb, 'student_proposal', $10, $11, $12, $13)
           on conflict (id) do nothing`,
          [
            tId,
            resolvedProjId,
            vId,
            sp.state,
            idx + 1,
            sp.title,
            daysFromToday(sp.dueOffset),
            sp.points,
            JSON.stringify(sp.owners),
            m1.id,
            sp.state === 'cancelled' ? 'Merged into final documentation sprint.' : null,
            sp.state === 'cancelled' ? cfg.mentor.id : null,
            sp.state === 'cancelled' ? new Date().toISOString() : null,
          ],
        );

        // Subtask & comment on first two tasks
        if (idx < 2) {
          await client.query(
            `insert into projexa.task_subtasks(id, task_id, project_id, title, completed, position, created_by)
             values($1, $2, $3, $4, $5, 1, $6)
             on conflict (id) do nothing`,
            [deterministicUuid(`sub:${cfg.key}:${sp.slug}`), tId, resolvedProjId, `Review ${sp.title} checklist`, sp.state === 'completed', m1.id],
          );
          await client.query(
            `insert into projexa.task_comments(id, task_id, project_id, author_id, body)
             values($1, $2, $3, $4, $5)
             on conflict (id) do nothing`,
            [deterministicUuid(`cmt:${cfg.key}:${sp.slug}`), tId, resolvedProjId, cfg.mentor.id, `Good progress on ${sp.title}.`],
          );
        }

        // Evidence items (6 per team = 18 total across 3 teams)
        if (idx < 6) {
          const evId = deterministicUuid(`ev:${cfg.key}:${sp.slug}`);
          const evVerId = deterministicUuid(`ev-ver:${cfg.key}:${sp.slug}`);
          const evState = sp.hasVerifiedEv ? 'verified' : idx === 3 ? 'submitted' : idx === 4 ? 'corrections' : idx === 5 ? 'draft' : 'rejected';
          const evKind = sp.owners.length > 1 ? 'collaborative' : 'individual';
          const contributors = sp.owners.map((o) => o.id);
          const evBody = {
            title: `${sp.title} Deliverable`,
            category: idx === 0 ? 'Documentation' : idx === 1 ? 'Database' : idx === 3 ? 'UI / UX Design' : 'Source Code',
            description: `Demonstration deliverable for ${sp.title}.`,
            kind: evKind,
            contributors,
            links: ['https://github.com/example/projexa/pull/10'],
          };
          await client.query(
            `insert into projexa.evidence_items(
               id, task_id, project_id, creator_id, kind, category, title, description, contributors, links, state, last_version, updated_by
             )
             values($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10::jsonb, $11, $12, $4)
             on conflict (id) do nothing`,
            [
              evId,
              tId,
              resolvedProjId,
              contributors[0],
              evKind,
              evBody.category,
              evBody.title,
              evBody.description,
              JSON.stringify(contributors),
              JSON.stringify(evBody.links),
              evState,
              evState === 'draft' ? 0 : 1,
            ],
          );

          const fileId = deterministicUuid(`ev-file:${cfg.key}:${sp.slug}`);
          const fileName = idx % 2 === 0 ? 'deliverable-report.pdf' : 'architecture-diagram.png';
          const fileMime = idx % 2 === 0 ? 'application/pdf' : 'image/png';
          const fileBytes = idx % 2 === 0 ? PDF_BYTES : PNG_BYTES;
          const fileSha = idx % 2 === 0 ? pdfSha : pngSha;
          const fileKey = `evidence/${resolvedProjId}/${evId}/${fileId}-${fileName}`;
          await storage.put(fileKey, fileBytes);

          await client.query(
            `insert into projexa.evidence_files(
               id, evidence_id, task_id, project_id, object_key, filename, content_type, bytes, checksum, uploader_id, state, ready_at
             )
             values($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'ready', now())
             on conflict (id) do nothing`,
            [
              fileId,
              evId,
              tId,
              resolvedProjId,
              fileKey,
              fileName,
              fileMime,
              fileBytes.length,
              fileSha,
              contributors[0],
            ],
          );

          if (evState !== 'draft') {
            await client.query(
              `insert into projexa.evidence_versions(
                 id, evidence_id, task_id, number, task_certification, task_revision, body, submitted_by
               )
               values($1, $2, $3, 1, $4, 1, $5::jsonb, $6)
               on conflict (id) do nothing`,
              [evVerId, evId, tId, vId, JSON.stringify({ ...evBody, fileIds: [fileId] }), contributors[0]],
            );
            if (['verified', 'corrections', 'rejected'].includes(evState)) {
              await client.query(
                `insert into projexa.evidence_reviews(version_id, reviewer_id, decision, reason, feedback)
                 values($1, $2, $3, $4, $5)
                 on conflict (version_id) do nothing`,
                [
                  evVerId,
                  cfg.mentor.id,
                  evState,
                  evState === 'verified' ? null : 'Please attach updated test results.',
                  evState === 'verified' ? 'Verified deliverable.' : 'Needs minor revision.',
                ],
              );
            }
          }

          if (sp.state === 'completed') {
            const subRevId = deterministicUuid(`tcr-sub:${cfg.key}:${sp.slug}`);
            await client.query(
              `insert into projexa.task_completion_reviews(id, task_id, project_id, action, actor_id, summary)
               values($1, $2, $3, 'submitted', $4, 'Submitted completed work with deliverable.')
               on conflict (id) do nothing`,
              [subRevId, tId, resolvedProjId, contributors[0]],
            );
            if (evState !== 'draft') {
              await client.query(
                `insert into projexa.task_completion_evidence(completion_review_id, evidence_version_id)
                 values($1, $2) on conflict do nothing`,
                [subRevId, evVerId],
              );
            }
            await client.query(
              `insert into projexa.task_completion_reviews(id, task_id, project_id, action, actor_id, feedback)
               values($1, $2, $3, 'certified', $4, 'Completion certified by mentor.')
               on conflict (id) do nothing`,
              [deterministicUuid(`tcr-cert:${cfg.key}:${sp.slug}`), tId, resolvedProjId, cfg.mentor.id],
            );
          }
        }
      }

      // Separate task proposals (draft, pending, corrections, rejected)
      const extraProposals = [
        { slug: 'prop-draft', title: 'Exportable Summary Draft', state: 'draft', feedback: null },
        { slug: 'prop-sub', title: 'Audit Log Filter Enhancement', state: 'submitted', feedback: null },
        { slug: 'prop-corr', title: 'Mobile Navigation Polish', state: 'corrections', feedback: 'Clarify responsive breakpoints.' },
        { slug: 'prop-rej', title: 'Unrelated AI Chatbot Idea', state: 'rejected', feedback: 'PROJEXA contains no AI features.' },
      ];
      for (const ep of extraProposals) {
        const pId = deterministicUuid(`tprop:${cfg.key}:${ep.slug}`);
        const pBody = {
          title: ep.title,
          description: `${ep.title} proposal.`,
          outcome: 'Deliverable verified.',
          effort: '4 hours',
          deliverables: 'UI + tests',
          evidence: 'Screenshots',
          priority: 'normal',
          start: daysFromToday(0),
          due: daysFromToday(10),
          points: 15,
          owners: [{ id: m2.id, share: 100 }],
          dependencies: [],
        };
        await client.query(
          `insert into projexa.task_proposals(id, project_id, state, revision, draft, author)
           values($1, $2, $3, $4, $5::jsonb, $6)
           on conflict (id) do nothing`,
          [pId, resolvedProjId, ep.state, ep.state === 'draft' ? 1 : 2, JSON.stringify(pBody), m2.id],
        );
        if (ep.state !== 'draft') {
          const pvId = deterministicUuid(`tprop-ver:${cfg.key}:${ep.slug}`);
          await client.query(
            `insert into projexa.task_versions(id, proposal_id, revision, body, actor)
             values($1, $2, 2, $3::jsonb, $4)
             on conflict (id) do nothing`,
            [pvId, pId, JSON.stringify(pBody), m2.id],
          );
          if (ep.feedback) {
            await client.query(
              `insert into projexa.task_decisions(version_id, actor, decision, reason)
               values($1, $2, $3, $4)
               on conflict (version_id) do nothing`,
              [pvId, cfg.mentor.id, ep.state, ep.feedback],
            );
          }
        }
      }

      // Private personal checklist item for leader
      await client.query(
        `insert into projexa.personal_todos(id, project_id, owner_id, title, description, priority, completed)
         values($1, $2, $3, 'Personal study: PostgreSQL indexing', 'Private checklist item (excluded from official progress).', 'normal', true)
         on conflict do nothing`,
        [deterministicUuid(`todo:${cfg.key}`), resolvedProjId, m1.id],
      );
    }

    // Milestones (3 per team = 9 total)
    {
      if (taskIds.length >= 4) {
      const msSpecs = [
        { slug: 'm1', title: 'Requirement Analysis', pos: 1, startOff: -16, dueOff: -8, taskSlugs: ['req', 'schema'], state: cfg.stageProfile === 'early' ? 'in_progress' : 'completed' },
        { slug: 'm2', title: 'Design and Development', pos: 2, startOff: -7, dueOff: 5, taskSlugs: ['auth', 'ui', 'api'], state: 'in_progress' },
        { slug: 'm3', title: 'Testing and Documentation', pos: 3, startOff: 6, dueOff: 16, taskSlugs: ['fe', 'test'], state: 'upcoming' },
      ];
      let prevMsId = null;
      for (const ms of msSpecs) {
        const msId = deterministicUuid(`ms:${cfg.key}:${ms.slug}`);
        const verId = deterministicUuid(`ms-ver:${cfg.key}:${ms.slug}`);
        const msBody = {
          title: ms.title,
          description: `${ms.title} stage for ${cfg.projectTitle}.`,
          outcomes: `All ${ms.title.toLowerCase()} tasks certified.`,
          startsOn: daysFromToday(ms.startOff),
          dueOn: daysFromToday(ms.dueOff),
          position: ms.pos,
          taskIds: taskIds.filter((t) => ms.taskSlugs.includes(t.slug)).map((t) => t.id),
          dependencyIds: prevMsId ? [prevMsId] : [],
        };
        await client.query(
          `insert into projexa.milestone_proposals(id, project_id, origin, state, revision, draft, author_id)
           values($1, $2, 'mentor_created', 'approved', 1, $3::jsonb, $4)
           on conflict (id) do nothing`,
          [msId, resolvedProjId, JSON.stringify(msBody), cfg.mentor.id],
        );
        await client.query(
          `insert into projexa.milestone_proposal_versions(id, proposal_id, revision, body, actor_id)
           values($1, $2, 1, $3::jsonb, $4)
           on conflict (id) do nothing`,
          [verId, msId, JSON.stringify(msBody), cfg.mentor.id],
        );
        await client.query(
          `insert into projexa.milestone_proposal_decisions(version_id, actor_id, decision, approved)
           values($1, $2, 'approved', $3::jsonb)
           on conflict (version_id) do nothing`,
          [verId, cfg.mentor.id, JSON.stringify(msBody)],
        );
        await client.query(
          `insert into projexa.milestones(
             id, project_id, approved_version_id, origin, originator_id,
             title, description, outcomes, starts_on, due_on, position, state,
             completed_by, completed_at
           )
           values($1, $2, $3, 'mentor_created', $4, $5, $6, $7, $8::date, $9::date, $10, $11, $12, $13)
           on conflict (id) do nothing`,
          [
            msId,
            resolvedProjId,
            verId,
            cfg.mentor.id,
            ms.title,
            msBody.description,
            msBody.outcomes,
            msBody.startsOn,
            msBody.dueOn,
            ms.pos,
            ms.state,
            ms.state === 'completed' ? cfg.mentor.id : null,
            ms.state === 'completed' ? istTimestamp(-7, 16, 0) : null,
          ],
        );
        for (const tid of msBody.taskIds) {
          await client.query(
            `insert into projexa.milestone_tasks(project_id, milestone_id, task_id) values($1, $2, $3) on conflict do nothing`,
            [resolvedProjId, msId, tid],
          );
          await client.query(`update projexa.official_tasks set milestone_id = $2 where id = $1`, [tid, msId]);
        }
        if (prevMsId) {
          await client.query(
            `insert into projexa.milestone_dependencies(project_id, milestone_id, prerequisite_id) values($1, $2, $3) on conflict do nothing`,
            [resolvedProjId, msId, prevMsId],
          );
        }
        prevMsId = msId;
      }
      }
    }

    // Meetings & Attendance (3 meetings per team = 9 total)
    const mtgCount = (await client.query(`select count(*)::int as n from projexa.meetings where team_id = $1`, [resolvedTeamId])).rows[0].n;
    if (mtgCount === 0) {
      const mSpecs = [
        { slug: 'past1', title: `${cfg.name} Sprint Kickoff`, offset: -9, hour: 10, mode: 'offline', venue: 'Seminar Room 204', state: 'completed', attend: ['present', 'present', 'absent', 'present'] },
        { slug: 'past2', title: `${cfg.name} Architecture Check-in`, offset: -3, hour: 15, mode: 'online', venue: 'https://meet.google.com/projexa-demo-sync', state: cfg.stageProfile === 'early' ? 'cancelled' : 'completed', attend: ['present', 'absent', 'present', 'present'] },
        { slug: 'upcoming', title: `${cfg.name} Progress Review`, offset: 2, hour: 11, mode: 'online', venue: 'https://meet.google.com/projexa-demo-next', state: 'scheduled', attend: null },
      ];
      for (const ms of mSpecs) {
        const mId = deterministicUuid(`mtg:${cfg.key}:${ms.slug}`);
        const startsAt = istTimestamp(ms.offset, ms.hour, 0);
        const endsAt = istTimestamp(ms.offset, ms.hour, 45);
        await client.query(
          `insert into projexa.meetings(
             id, session_id, team_id, project_id, origin, organizer_id,
             title, agenda, mode, venue, starts_at, ends_at, state,
             cancellation_reason, cancelled_by, cancelled_at, completed_by, completed_at, attendance_finalized_at, attendance_finalized_by
           )
           values($1, $2, $3, $4, 'mentor_created', $5, $6, $7, $8, $9, $10::timestamptz, $11::timestamptz, $12, $13, $14, $15, $16, $17, $18, $19)`,
          [
            mId,
            sessionId,
            resolvedTeamId,
            resolvedProjId,
            cfg.mentor.id,
            ms.title,
            `Review deliverables and blockers for ${cfg.projectTitle}.`,
            ms.mode,
            ms.venue,
            startsAt,
            endsAt,
            ms.state,
            ms.state === 'cancelled' ? 'Rescheduled due to exam prep.' : null,
            ms.state === 'cancelled' ? cfg.mentor.id : null,
            ms.state === 'cancelled' ? startsAt : null,
            ms.state === 'completed' ? cfg.mentor.id : null,
            ms.state === 'completed' ? endsAt : null,
            ms.state === 'completed' ? endsAt : null,
            ms.state === 'completed' ? cfg.mentor.id : null,
          ],
        );

        for (let i = 0; i < cfg.members.length; i++) {
          const mem = cfg.members[i];
          await client.query(
            `insert into projexa.meeting_participants(meeting_id, student_id, added_by) values($1, $2, $3) on conflict do nothing`,
            [mId, mem.id, cfg.mentor.id],
          );
          if (ms.state === 'completed' && ms.attend) {
            await client.query(
              `insert into projexa.meeting_attendance(meeting_id, student_id, status, remarks, recorded_by)
               values($1, $2, $3, $4, $5) on conflict do nothing`,
              [mId, mem.id, ms.attend[i], ms.attend[i] === 'present' ? 'Attended' : 'Absent', cfg.mentor.id],
            );
          }
        }

        if (ms.slug === 'past1') {
          const jId = deterministicUuid(`jrn:${cfg.key}`);
          await client.query(
            `insert into projexa.meeting_journals(id, meeting_id, author_id, discussion_summary, mentor_feedback, decisions_made)
             values($1, $2, $3, 'Reviewed initial requirements and task breakdown.', 'Keep evidence linked to official tasks.', 'Proceed with implementation sprint.')
             on conflict do nothing`,
            [jId, mId, cfg.mentor.id],
          );
          await client.query(
            `insert into projexa.meeting_journal_versions(id, journal_id, version, discussion_summary, mentor_feedback, decisions_made, change_reason, actor_id)
             values($1, $2, 1, 'Reviewed initial requirements and task breakdown.', 'Keep evidence linked to official tasks.', 'Proceed with implementation sprint.', 'Initial journal', $3)
             on conflict do nothing`,
            [deterministicUuid(`jrn-v1:${cfg.key}`), jId, cfg.mentor.id],
          );
          await client.query(
            `insert into projexa.meeting_action_items(id, meeting_id, title, description, assignee_ids, due_on, created_by)
             values($1, $2, 'Prepare deployment checklist', 'Document environment variables and build steps.', $3::jsonb, $4::date, $5)
             on conflict do nothing`,
            [deterministicUuid(`ai:${cfg.key}`), mId, JSON.stringify([cfg.members[1].id]), daysFromToday(6), cfg.mentor.id],
          );
        }
      }

      // Pending reason-only student meeting request
      await client.query(
        `insert into projexa.meeting_requests(
           id, team_id, project_id, requested_by, scope, state, title, agenda, reason,
           meeting_date, start_time, duration_minutes, mode, venue, participant_ids
         )
         values($1, $2, $3, $4, 'team', 'pending', 'Clarify evidence verification criteria.', 'Clarify evidence verification criteria.', 'Clarify evidence verification criteria.', null, null, null, null, '', $5::jsonb)
         on conflict do nothing`,
        [deterministicUuid(`mreq:${cfg.key}`), resolvedTeamId, resolvedProjId, cfg.members[2].id, JSON.stringify(cfg.members.map((m) => m.id))],
      );
    }

    // Seed deduplicated notifications for team members
    for (const mem of cfg.members) {
      await client.query(
        `insert into projexa.notifications(recipient_id, event_type, category, priority, title, message, href, dedup_key)
         values($1, 'PROJECT_APPROVED', 'project', 'important', 'Project proposal approved', $2, '/student/project', $3)
         on conflict (recipient_id, dedup_key) do nothing`,
        [mem.id, `${cfg.mentor.full_name} approved "${cfg.projectTitle}".`, `demo-notif-proj:${cfg.key}:${mem.id}`],
      );
      await client.query(
        `insert into projexa.notifications(recipient_id, event_type, category, priority, title, message, href, dedup_key, read_at)
         values($1, 'TEAM_FINALIZED', 'team', 'normal', 'Team finalized', $2, '/student/team', $3, now() - interval '15 days')
         on conflict (recipient_id, dedup_key) do nothing`,
        [mem.id, `${cfg.name} (${cfg.groupNumber}) has been finalized.`, `demo-notif-team:${cfg.key}:${mem.id}`],
      );
    }

    // Seed final submission container + 3 default requirements idempotently for demo team
    const fSubId = deterministicUuid(`fsub:${cfg.key}`);
    await client.query(
      `insert into projexa.final_submissions(id, project_id, team_id, session_id, state, draft_summary, draft_repository_url, draft_updated_by)
       values($1, $2, $3, $4, 'draft', $5, $6, $7)
       on conflict (project_id) do nothing`,
      [
        fSubId,
        resolvedProjId,
        resolvedTeamId,
        sessionId,
        cfg.key === 'alpha' ? `Final submission draft for ${cfg.projectTitle}.` : '',
        cfg.key === 'alpha' ? 'https://github.com/example/projexa-alpha' : '',
        cfg.members[0].id,
      ],
    );
    const resolvedFSubId = (
      await client.query(`select id from projexa.final_submissions where project_id = $1`, [resolvedProjId])
    ).rows[0].id;
    const defReqs = [
      { key: 'final_report', name: 'Final Project Report', inst: 'Upload the complete final project report (PDF or DOCX).', kind: 'file', fmts: ['pdf', 'docx'], pos: 1 },
      { key: 'final_presentation', name: 'Final Project Presentation', inst: 'Upload the final presentation deck (PPTX or PDF).', kind: 'file', fmts: ['pptx', 'pdf'], pos: 2 },
      { key: 'source_repository', name: 'Source Code Repository Link', inst: 'Provide a valid HTTPS link to your source code repository.', kind: 'link', fmts: [], pos: 3 },
    ];
    for (const dr of defReqs) {
      await client.query(
        `insert into projexa.final_submission_requirements(
           id, submission_id, project_id, req_key, name, instructions, kind, accepted_formats, is_default, is_required, position
         )
         values($1, $2, $3, $4, $5, $6, $7, $8::jsonb, true, true, $9)
         on conflict (submission_id, req_key) do nothing`,
        [
          deterministicUuid(`fsub-req:${cfg.key}:${dr.key}`),
          resolvedFSubId,
          resolvedProjId,
          dr.key,
          dr.name,
          dr.inst,
          dr.kind,
          JSON.stringify(dr.fmts),
          dr.pos,
        ],
      );
    }
    if (cfg.key === 'alpha') {
      const repReqRow = (
        await client.query(
          `select id from projexa.final_submission_requirements where submission_id = $1 and req_key = 'final_report'`,
          [resolvedFSubId],
        )
      ).rows[0];
      if (repReqRow) {
        const repFileId = deterministicUuid('fsub-file:alpha:report');
        const repKey = `final-submissions/${resolvedProjId}/${repFileId}-demo-final-report.pdf`;
        await storage.put(repKey, PDF_BYTES);
        await client.query(
          `insert into projexa.final_submission_files(
             id, submission_id, project_id, requirement_id, object_key, filename, content_type, bytes, checksum, uploader_id, in_draft
           )
           values($1, $2, $3, $4, $5, 'demo-final-report.pdf', 'application/pdf', $6, $7, $8, true)
           on conflict (id) do nothing`,
          [repFileId, resolvedFSubId, resolvedProjId, repReqRow.id, repKey, PDF_BYTES.length, pdfSha, cfg.members[2].id],
        );
      }
    }

    await client.query('commit');
    } catch (err) {
      await client.query('rollback').catch(() => {});
      throw err;
    } finally {
      client.release();
    }

    // Record authoritative progress snapshots via progressService
    await progressService.recordSnapshotsForTeam(resolvedTeamId, 'demo_seed_baseline');
  }

  return { seeded: true, teams: teamConfigs.map((c) => c.name) };
}
