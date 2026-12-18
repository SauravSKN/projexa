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
      isIncomplete: boolean;
      mentorName: string | null;
      leaderName: string | null;
      myResponsibilities: string[];
      memberCount: number;
    } | null;
  };
  project: {
    available: boolean;
    data: {
      id: string;
      projectCode?: string | null;
      title: string;
      state: string;
      completionState: string | null;
      currentVersionNumber?: number | null;
      openModificationState?: string | null;
      latestFeedback?: string | null;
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

export interface ProfileCompletionSummary {
  percentage: number;
  completedSections: string[];
  missingSections: string[];
}

export interface StudentProfileDetails {
  technicalSkills: string[];
  programmingLanguages: string[];
  softSkills: string[];
  experience: string;
  interests: string;
  leadershipPreference: LeadershipPreference | null;
  preferredResponsibilities: string[];
  githubUrl: string;
  portfolioUrl: string;
  hasAvatar: boolean;
  avatarUrl: string | null;
  updatedAt: string | null;
  completion?: ProfileCompletionSummary;
}

export interface UpdateStudentProfileInput {
  technicalSkills?: string[];
  programmingLanguages?: string[];
  softSkills?: string[];
  experience?: string;
  interests?: string;
  leadershipPreference?: LeadershipPreference | null;
  preferredResponsibilities?: string[];
  githubUrl?: string;
  portfolioUrl?: string;
}

export const RESPONSIBILITY_TAGS = [
  'Frontend Development',
  'Backend Development',
  'Full-stack Development',
  'UI/UX Design',
  'Database Management',
  'Testing and QA',
  'Documentation',
  'Research and Planning',
  'Deployment and DevOps',
] as const;

export type LeadershipWillingness = 'yes' | 'no' | 'maybe';

export type DirectoryAvailability =
  | 'available'
  | 'pending_invite'
  | 'accepted_invite'
  | 'on_team'
  | 'ineligible';

export interface DirectoryStudentItem {
  id: string;
  fullName: string;
  email: string;
  enrollment: string | null;
  rollNumber: string | null;
  department: string | null;
  batch: string | null;
  sessionId: string | null;
  sessionCode: string | null;
  sessionLabel: string | null;
  academicYear: string | null;
  semester: string | null;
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
  profileCompleted: boolean;
  availability: DirectoryAvailability;
  currentTeam: {
    id: string;
    name: string;
    groupNumber: string | null;
    state: string;
    mentorName: string;
    isLeader: boolean;
  } | null;
}

export interface DirectoryListResponse {
  items: DirectoryStudentItem[];
  total: number;
  page: number;
  hasNext: boolean;
  sessions: AcademicSessionOption[];
  stats: {
    total: number;
    available: number;
    pendingInvite: number;
    acceptedDraft: number;
    onTeam: number;
  };
  facets: {
    departments: string[];
    skills: string[];
    languages: string[];
    semesters: string[];
    batches: string[];
  };
}

export interface TeamInvitationItem {
  id: string;
  teamId: string;
  teamName: string;
  sessionId: string;
  sessionLabel: string;
  mentorId: string;
  mentorName: string;
  studentId: string;
  studentName?: string;
  studentEmail?: string;
  enrollment?: string | null;
  rollNumber?: string | null;
  technicalSkills?: string[];
  programmingLanguages?: string[];
  state: 'pending' | 'accepted' | 'declined' | 'cancelled' | 'expired';
  leadershipWillingness: LeadershipWillingness | null;
  preferredResponsibilities: string[];
  createdAt: string;
  decidedAt: string | null;
  expiresAt: string;
  lastRemindedAt?: string | null;
  existingMembers?: Array<{ fullName: string; state: string }>;
}

export interface MembershipHistoryItem {
  id: string;
  studentId: string;
  fullName: string;
  enrollment: string | null;
  rollNumber: string | null;
  joinedAt: string;
  endedAt: string;
  endedReason: string | null;
  removedByName: string | null;
  wasLeader: boolean;
  responsibilities: string[];
}

export interface TeamRequestItem {
  id: string;
  teamId: string;
  studentId: string;
  studentName: string;
  studentEmail: string;
  requestType: 'responsibility_change' | 'leave_team';
  status: 'pending' | 'approved' | 'rejected' | 'cancelled';
  currentResponsibilities: string[];
  requestedResponsibilities: string[];
  reason: string;
  decisionReason: string | null;
  decidedByName: string | null;
  createdAt: string;
  decidedAt: string | null;
}

export interface TeamActivityItem {
  id: string;
  kind: string;
  summary: string;
  actorName: string | null;
  createdAt: string;
}

export interface TeammateProfileDetail {
  id: string;
  fullName: string;
  technicalSkills: string[];
  programmingLanguages: string[];
  softSkills: string[];
  experience: string;
  interests: string;
  githubUrl: string;
  portfolioUrl: string;
  hasAvatar: boolean;
  avatarUrl: string | null;
  isLeader: boolean;
  assignedResponsibilities: string[];
}

export interface TeamMemberItem {
  membershipId: string | null;
  studentId: string;
  fullName: string;
  email: string;
  enrollment: string | null;
  rollNumber: string | null;
  technicalSkills: string[];
  programmingLanguages: string[];
  isLeader: boolean;
  leadershipWillingness: LeadershipWillingness | null;
  preferredResponsibilities: string[];
  assignedResponsibilities: string[];
}

export interface MentorTeamDetail {
  id: string;
  name: string;
  sessionId: string;
  sessionLabel: string;
  department: string;
  mentorName?: string;
  state: 'forming' | 'approved' | 'rejected';
  groupNumber: string | null;
  leaderId: string | null;
  createdAt: string;
  finalizedAt: string | null;
  invitations: TeamInvitationItem[];
  members: TeamMemberItem[];
  membershipHistory: MembershipHistoryItem[];
  requests: TeamRequestItem[];
  readiness: {
    acceptedCount: number;
    minSize: number;
    maxSize: number;
    availableSlots: number;
    isIncomplete: boolean;
    hasLeader: boolean;
    canFinalize: boolean;
    blockers: string[];
  };
}

export interface StudentTeamWorkspaceResponse {
  invitations: TeamInvitationItem[];
  generalPreferredResponsibilities: string[];
  activeTeam: {
    id: string;
    name: string;
    sessionId: string;
    sessionLabel: string;
    state: 'forming' | 'approved' | 'rejected';
    groupNumber: string | null;
    mentorName: string;
    mentorEmail: string | null;
    leaderId: string | null;
    isIncomplete: boolean;
    myPreferences: {
      leadershipWillingness: LeadershipWillingness | null;
      preferredResponsibilities: string[];
    };
    myResponsibilities: string[];
    members: TeamMemberItem[];
    requests: TeamRequestItem[];
    activity: TeamActivityItem[];
  } | null;
}

export type NotificationCategory = 'team' | 'student_requests' | 'account' | 'academic_updates' | 'project';
export type NotificationPriority = 'normal' | 'important' | 'urgent';

export interface NotificationItem {
  id: string;
  eventType: string;
  category: NotificationCategory;
  priority: NotificationPriority;
  title: string;
  message: string;
  entityType: string | null;
  entityId: string | null;
  href: string;
  readAt: string | null;
  createdAt: string;
}

export interface AdminTeamOverviewItem {
  id: string;
  name: string;
  groupNumber: string | null;
  state: 'forming' | 'approved' | 'rejected';
  department: string;
  sessionId: string;
  sessionLabel: string;
  mentorId: string;
  mentorName: string;
  leaderName: string | null;
  activeMemberCount: number;
  maxSize: number;
  isIncomplete: boolean;
  createdAt: string;
  finalizedAt: string | null;
  members: Array<{
    studentId: string;
    fullName: string;
    enrollment: string | null;
    rollNumber: string | null;
    batch: string | null;
    isLeader: boolean;
    assignedResponsibilities: string[];
  }>;
}

export interface AdminUnassignedStudentItem {
  id: string;
  fullName: string;
  email: string;
  enrollment: string | null;
  rollNumber: string | null;
  department: string | null;
  semester: string | null;
  batch: string | null;
  sessionLabel: string | null;
  allocationStatus: 'no_team' | 'pending_invite' | 'accepted_draft' | 'removed_previously' | 'on_team';
}

export interface AdminTeamStats {
  registeredStudents: number;
  totalTeams: number;
  draftTeams: number;
  validFinalizedTeams: number;
  incompleteFinalizedTeams: number;
  assignedStudents: number;
  unassignedStudents: number;
  pendingInvitations: number;
}

export interface AdminTeamsMonitoringResponse {
  stats: AdminTeamStats;
  teams: AdminTeamOverviewItem[];
  unassignedStudents: AdminUnassignedStudentItem[];
  incompleteTeams: AdminTeamOverviewItem[];
  facets: {
    mentors: Array<{ id: string; fullName: string }>;
    departments: string[];
    sessions: AcademicSessionOption[];
    batches: string[];
  };
}

export interface AdminAuditLogItem {
  id: number;
  action: string;
  actorId: string | null;
  actorName: string | null;
  actorRole: string | null;
  targetId: string | null;
  targetName: string | null;
  teamId: string | null;
  teamName: string | null;
  groupNumber: string | null;
  reason: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export interface AdminAuditHistoryResponse {
  items: AdminAuditLogItem[];
  total: number;
  page: number;
  hasNext: boolean;
}

export interface NotificationsResponse {
  items: NotificationItem[];
  unreadCount: number;
  total: number;
  page: number;
  hasNext: boolean;
}

export interface MeProfileResponse {
  profile: Profile;
  studentProfile: StudentProfileDetails | null;
}

export interface ProposalContent {
  title: string;
  domain: string;
  abstract: string;
  problem: string;
  objectives: string;
  solution: string;
  technology: string;
  scope: string;
  outcomes: string;
}

export interface ProjectAttachmentItem {
  id: string;
  filename: string;
  contentType: string;
  bytes: number;
  createdAt?: string;
  downloadUrl: string;
}

export interface SimilarityMatchItem {
  projectId: string | null;
  projectCode: string | null;
  title: string;
  match: 'exact' | 'similar';
  score: number;
}

export interface ProjectVersionItem {
  id: string;
  number: number;
  modificationId: string | null;
  proposal: ProposalContent;
  similarTopics: SimilarityMatchItem[];
  groupNumber: string;
  submittedByName: string;
  submittedAt: string;
  decision: 'approved' | 'corrections' | 'rejected' | null;
  feedback: string | null;
  reviewedAt: string | null;
  reviewerName: string | null;
  isApproved: boolean;
  isPending: boolean;
  attachments: ProjectAttachmentItem[];
}

export interface ProjectModificationItem {
  id: string;
  baseVersionId: string;
  reason: string;
  state: 'draft' | 'awaiting_review' | 'corrections' | 'rejected' | 'approved' | 'withdrawn';
  revision: number;
  proposedProposal: ProposalContent;
  changedFields: string[];
  openedByName: string;
  submittedByName: string | null;
  submittedAt: string | null;
  reviewedByName: string | null;
  reviewFeedback: string | null;
  reviewedAt: string | null;
  openedAt: string;
  resolvedAt: string | null;
}

export interface ProjectActivityItem {
  id: string;
  kind: string;
  summary: string;
  actorName: string | null;
  createdAt: string;
}

export type ProjectLifecycleState = 'draft' | 'awaiting_review' | 'corrections' | 'rejected' | 'approved';

export interface ProjectDetail {
  id: string;
  projectCode: string;
  teamId: string;
  teamName: string;
  groupNumber: string | null;
  department: string;
  sessionId: string;
  sessionLabel: string;
  mentorName: string;
  mentorEmail: string;
  state: ProjectLifecycleState;
  title: string;
  approvedVersionId: string | null;
  pendingVersionId: string | null;
  openModificationId: string | null;
  createdAt: string;
  updatedAt: string;
  draft: {
    revision: number;
    proposal: Partial<ProposalContent>;
    updatedAt: string;
    updatedByName: string;
    attachments: ProjectAttachmentItem[];
  } | null;
  approvedVersion: ProjectVersionItem | null;
  pendingVersion: ProjectVersionItem | null;
  versions: ProjectVersionItem[];
  openModification: ProjectModificationItem | null;
  modificationHistory: ProjectModificationItem[];
  similarity: SimilarityMatchItem[];
  activity: ProjectActivityItem[];
  readiness?: {
    isReady: boolean;
    blockers: string[];
    memberCount: number;
  };
}

export interface StudentProjectWorkspaceResponse {
  eligible: boolean;
  isLeader: boolean;
  team?: {
    id: string;
    name: string;
    groupNumber: string | null;
    sessionId: string;
    sessionLabel: string;
    department: string;
    mentorName: string;
    mentorEmail: string;
  };
  readiness: {
    isReady: boolean;
    blockers: string[];
    memberCount: number;
  };
  project: ProjectDetail | null;
}

export interface MentorProjectsResponse {
  items: ProjectDetail[];
  counts: {
    total: number;
    pendingProposalReviews: number;
    pendingModificationReviews: number;
    totalPendingReviews: number;
    approved: number;
    corrections: number;
  };
}

export interface AdminProjectsMonitoringResponse {
  stats: {
    validFinalizedTeams: number;
    teamsWithoutProposal: number;
    draftProposals: number;
    pendingReviews: number;
    correctionsRequested: number;
    rejectedProposals: number;
    approvedProjects: number;
    pendingModifications: number;
  };
  items: ProjectDetail[];
  facets: {
    mentors: Array<{ id: string; fullName: string }>;
    departments: string[];
    sessions: AcademicSessionOption[];
  };
}

export type ApiEnvelope<T> =
  | { success: true; data: T }
  | { success: false; error: { code: string; message: string; details?: unknown } };
