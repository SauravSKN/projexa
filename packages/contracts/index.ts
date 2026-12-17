export type Role = 'student' | 'mentor' | 'admin';

export type AccountStatus = 'active' | 'disabled';

export const ROLES: readonly Role[] = ['student', 'mentor', 'admin'] as const;

export const roleLabels: Record<Role, string> = {
  student: 'Student',
  mentor: 'Mentor',
  admin: 'Admin',
};

export interface Profile {
  id: string;
  email: string;
  fullName: string;
  role: Role;
  status: AccountStatus;
  mustChangePassword: boolean;
  createdAt: string;
  enrollment: string | null;
  rollNumber: string | null;
  department: string | null;
  academicSessionId: string | null;
  academicSession: string | null;
  academicYear: string | null;
  semester: string | null;
  batch: string | null;
}

export interface NewAccountInput {
  fullName: string;
  email: string;
  role: 'student' | 'mentor';
  enrollment?: string;
  rollNumber?: string;
  department?: string;
  academicSessionId?: string;
  semester?: string;
  batch?: string;
}

export interface UpdateStudentAcademicsInput {
  enrollment: string;
  rollNumber?: string;
  department: string;
  academicSessionId?: string | null;
  semester?: string;
  batch?: string;
}

export interface ProvisionedAccount {
  user: Profile;
  temporaryPassword: string;
  temporaryUntil: string;
}

export interface UserPage {
  users: Profile[];
  total: number;
  page: number;
  pageSize: number;
  hasNext: boolean;
}

export interface AcademicSessionOption {
  id: string;
  code: string;
  label: string;
  academicYear: string;
  semester: string;
  department: string;
  eligibleBatches: string[];
  state: 'draft' | 'active' | 'closed';
  open: boolean;
}

export interface ImportRow {
  line: number;
  data: {
    fullName: string;
    email: string;
    enrollment: string;
    rollNumber?: string;
    department: string;
    batch: string;
    sessionCode: string;
  };
  errors: string[];
}

export interface ImportRowResult {
  line: number;
  email: string;
  outcome: 'created' | 'skipped' | 'failed';
  messages: string[];
  user?: Profile;
  temporaryPassword?: string;
  temporaryUntil?: string;
}

export interface ImportResult {
  created: number;
  skipped: number;
  failed: number;
  results: ImportRowResult[];
}

export interface AuditEvent {
  id: number;
  action: string;
  reason: string | null;
  createdAt: string;
  actorName: string | null;
  targetName: string | null;
}

export interface HealthResponse {
  status: 'ok';
  database: 'connected';
  roles: Role[];
  timestamp: string;
}

export type StudentStage =
  | 'no_team'
  | 'team_pending'
  | 'needs_project'
  | 'proposal_pending'
  | 'active'
  | 'final_pending'
  | 'archived';

export interface ProgressComponent {
  earned: number;
  possible: number;
  missing: number;
  eligible: number;
  status: 'available' | 'incomplete' | 'unavailable';
  complete: boolean;
  percent: number | null;
  weight: number;
  contribution: number | null;
}

export interface ProgressScore {
  components: {
    task: ProgressComponent;
    evidence: ProgressComponent;
    attendance: ProgressComponent;
  };
  overall: number | null;
  partial: number | null;
  coveredWeight: number;
  status: 'complete' | 'incomplete' | 'partial' | 'unavailable';
  provisional: true;
  outstanding: number;
  pendingCorrections: number;
  excused: number;
}

export interface DashboardTaskItem {
  id: string;
  title: string;
  state: 'todo' | 'in_progress' | 'in_review' | 'completed';
  dueOn: string | null;
  overdue: boolean;
  points: number;
}

export interface DashboardApprovalItem {
  id: string;
  kind: 'proposal' | 'task' | 'evidence' | 'milestone' | 'attendance_correction' | 'team_invitation';
  title: string;
  status: string;
  updatedAt: string;
}

export interface DashboardMeetingItem {
  id: string;
  title: string;
  startsAt: string;
  endsAt: string;
  state: string;
  location: string | null;
}

export interface DashboardMilestoneItem {
  id: string;
  title: string;
  state: string;
  dueOn: string | null;
}

export interface DashboardActivityItem {
  id: string;
  summary: string;
  category: string;
  createdAt: string;
}

export interface StudentDashboardResponse {
  student: {
    id: string;
    fullName: string;
    email: string;
    enrollment: string | null;
    rollNumber: string | null;
    department: string | null;
    academicSession: string | null;
    academicYear: string | null;
    semester: string | null;
    batch: string | null;
  };
  stage: StudentStage;
  institutionDate: string;
  team: {
    available: boolean;
    data: {
      id: string;
      name: string;
      groupNumber: string | null;
      state: string;
      mentorName: string | null;
      memberCount: number;
    } | null;
  };
  project: {
    available: boolean;
    data: {
      id: string;
      title: string;
      state: string;
      completionState: string | null;
    } | null;
  };
  progress: {
    available: boolean;
    team: ProgressScore | null;
    individual: ProgressScore | null;
  };
  tasks: {
    available: boolean;
    total: number;
    overdueCount: number;
    upcoming: DashboardTaskItem[];
  };
  approvals: {
    available: boolean;
    pendingCount: number;
    items: DashboardApprovalItem[];
  };
  milestone: {
    available: boolean;
    current: DashboardMilestoneItem | null;
  };
  meetings: {
    available: boolean;
    nextMeeting: DashboardMeetingItem | null;
    attendanceSummary: {
      present: number;
      absent: number;
      excused: number;
      notRecorded: number;
      eligible: number;
      percent: number | null;
    } | null;
  };
  activity: {
    available: boolean;
    items: DashboardActivityItem[];
  };
}

export type LeadershipPreference = 'prefer_leader' | 'prefer_member' | 'either';

export interface StudentProfileDetails {
  technicalSkills: string[];
  programmingLanguages: string[];
  softSkills: string[];
  experience: string;
  interests: string;
  leadershipPreference: LeadershipPreference | null;
  githubUrl: string;
  portfolioUrl: string;
  hasAvatar: boolean;
  avatarUrl: string | null;
  updatedAt: string | null;
}

export interface UpdateStudentProfileInput {
  technicalSkills?: string[];
  programmingLanguages?: string[];
  softSkills?: string[];
  experience?: string;
  interests?: string;
  leadershipPreference?: LeadershipPreference | null;
  githubUrl?: string;
  portfolioUrl?: string;
}

export interface MeProfileResponse {
  profile: Profile;
  studentProfile: StudentProfileDetails | null;
}

export type ApiEnvelope<T> =
  | { success: true; data: T }
  | { success: false; error: { code: string; message: string; details?: unknown } };
