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
  tempCredentialStatus?: 'changed' | 'pending_available' | 'pending_unavailable' | 'expired' | 'revoked';
  createdAt: string;
  enrollment: string | null;
  rollNumber: string | null;
  department: string | null;
  academicSessionId: string | null;
  academicSession: string | null;
  academicYear: string | null;
  semester: string | null;
  batch: string | null;
  division?: string | null;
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
  division?: string;
}

export interface UpdateStudentAcademicsInput {
  enrollment: string;
  rollNumber?: string;
  department: string;
  academicSessionId?: string | null;
  semester?: string;
  batch?: string;
  division?: string;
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
    todoCount?: number;
    inProgressCount?: number;
    inReviewCount?: number;
    correctionsCount?: number;
    completedCount?: number;
    pendingProposalsCount?: number;
    overdueCount: number;
    upcoming: DashboardTaskItem[];
    evidenceSummary?: {
      submitted: number;
      pending: number;
      corrections: number;
      verified: number;
      reverification: number;
    };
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
  finalSubmission?: {
    available: boolean;
    state: 'unavailable' | 'not_started' | 'draft' | 'submitted' | 'corrections' | 'approved';
    missingRequiredCount: number;
    latestVersionNumber: number | null;
    approvedVersionNumber: number | null;
  };
  meetings: {
    available: boolean;
    nextMeeting: DashboardMeetingItem | null;
    upcomingCount?: number;
    pendingRequestsCount?: number;
    pendingCorrectionsCount?: number;
    actionItemsCount?: number;
    attendanceSummary: {
      present: number;
      absent: number;
      excused: number;
      notRecorded: number;
      eligible: number;
      percent: number | null;
    } | null;
  };
  otherTeamsProgress?: OtherTeamProgressItem[];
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
  mobileNumber: string;
  skills: string[];
  technicalSkills: string[];
  programmingLanguages: string[];
  softSkills: string[];
  experience: string;
  interests: string;
  leadershipPreference: LeadershipPreference | null;
  preferredResponsibilities: string[];
  professionalLinks: string[];
  githubUrl: string;
  portfolioUrl: string;
  hasAvatar: boolean;
  avatarUrl: string | null;
  updatedAt: string | null;
  completion?: ProfileCompletionSummary;
}

export interface UpdateStudentProfileInput {
  mobileNumber?: string;
  skills?: string[];
  technicalSkills?: string[];
  programmingLanguages?: string[];
  softSkills?: string[];
  experience?: string;
  interests?: string;
  leadershipPreference?: LeadershipPreference | null;
  preferredResponsibilities?: string[];
  professionalLinks?: string[];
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
  division?: string | null;
  sessionId: string | null;
  sessionCode: string | null;
  sessionLabel: string | null;
  academicYear: string | null;
  semester: string | null;
  mobileNumber?: string | null;
  skills?: string[];
  technicalSkills: string[];
  programmingLanguages: string[];
  softSkills: string[];
  experience: string;
  interests: string;
  leadershipPreference: LeadershipPreference | null;
  professionalLinks?: string[];
  githubUrl: string;
  portfolioUrl: string;
  hasAvatar: boolean;
  avatarUrl: string | null;
  profileCompleted: boolean;
  availability: DirectoryAvailability;
  eligibilityLabel?: string;
  ineligibilityReason?: string | null;
  ineligibilityReasons?: string[];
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
    divisions?: string[];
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
  division?: string | null;
  mentorName?: string;
  state: 'forming' | 'approved' | 'rejected' | 'disbanded';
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
  monitoring?: MentorTeamMonitoringSummary | null;
}

export interface MentorProfileData {
  designation: string;
  qualifications: string;
  technicalExpertise: string[];
  specialization: string;
  teachingExperience: string;
  industryExperience: string;
  bio: string;
  contactDetails: string;
  githubUrl: string;
  linkedinUrl: string;
  hasAvatar: boolean;
  avatarUrl: string | null;
  updatedAt: string | null;
}

export interface MentorProfileResponse {
  profile: {
    id: string;
    email: string;
    fullName: string;
    role: Role;
    status: AccountStatus;
    department: string;
    createdAt: string;
  };
  mentorProfile: MentorProfileData;
}

export interface AssignedMentorPublicProfile extends MentorProfileData {
  id: string;
  fullName: string;
  email: string;
  department: string;
}

export interface MentorTeamMonitoringSummary {
  projectId: string | null;
  projectCode: string | null;
  projectTitle: string | null;
  projectStatus: string;
  overallProgress: number | null;
  progressCalculationState: 'complete' | 'provisional' | 'unavailable';
  pendingReviewCount: number;
  pendingReviews: {
    projectProposals: number;
    projectModifications: number;
    taskProposals: number;
    taskCompletions: number;
    evidenceReviews: number;
    meetingRequests: number;
    attendanceCorrections: number;
    finalSubmissions: number;
  };
  finalSubmissionStatus: string;
  finalSubmissionApprovedVersion: number | null;
  taskSummary: {
    total: number;
    todo: number;
    inProgress: number;
    inReview: number;
    completed: number;
    totalPoints: number;
    certifiedPoints: number;
  };
  evidenceSummary: {
    total: number;
    verified: number;
    pending: number;
    corrections: number;
    rejected: number;
  };
  meetingSummary: {
    total: number;
    upcoming: number;
    completed: number;
  };
}

export interface MentorTeamMonitoringDetail {
  team: {
    id: string;
    name: string;
    state: string;
    groupNumber: string | null;
    leaderId: string | null;
    sessionId: string;
    sessionCode: string;
    sessionLabel: string;
    academicYear: string;
    semester: string;
    department: string;
    mentorId: string;
    mentorName: string;
    mentorEmail: string;
  };
  members: Array<{
    studentId: string;
    fullName: string;
    email: string;
    enrollment: string | null;
    rollNumber: string | null;
    batch: string | null;
    division?: string | null;
    isLeader: boolean;
    assignedResponsibilities: string[];
  }>;
  project: {
    id: string;
    projectCode: string;
    state: string;
    title: string | null;
    approvedVersionNumber: number | null;
    approvedProposal: ProposalContent | null;
  } | null;
  summary: MentorTeamMonitoringSummary;
  teamProgress: AuthoritativeProgressResult | null;
  teammatesProgress: TeammateProgressSummary[];
}

export interface ClassificationDepartment {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
  createdAt: string;
}

export interface ClassificationBatch {
  id: string;
  code: string;
  label: string;
  isActive: boolean;
  createdAt: string;
}

export interface ClassificationSemester {
  id: string;
  code: string;
  label: string;
  departmentCode: string | null;
  isActive: boolean;
  createdAt: string;
}

export interface AcademicClassificationsResponse {
  departments: ClassificationDepartment[];
  batches: ClassificationBatch[];
  semesters: ClassificationSemester[];
}

export interface AdminAcademicSessionItem {
  id: string;
  code: string;
  label: string;
  academicYear: string;
  semester: string;
  department: string;
  eligibleBatches: string[];
  eligibleDepartments: string[];
  eligibleSemesters: string[];
  state: 'draft' | 'active' | 'closed';
  statusLabel: string;
  startsOn: string;
  endsOn: string;
  archivedAt: string | null;
  archiveReason: string | null;
  eligibleStudents: number;
  assignedStudents: number;
  unassignedStudents: number;
  mentorCount: number;
  teamCount: number;
  projectCount: number;
  finalSubmissionCount: number;
}

export interface EligibilityPreviewResponse {
  sessionId: string;
  totalMatching: number;
  eligible: number;
  alreadyAssigned: number;
  unassigned: number;
  restricted: number;
  conflictingSessions: Array<{ id: string; code: string; label: string }>;
}

export interface SessionClosurePreviewResponse {
  session: AdminAcademicSessionItem;
  teamCount: number;
  formingTeams: number;
  approvedProjects: number;
  pendingProjectReviews: number;
  pendingProjectModifications: number;
  pendingTaskProposals: number;
  pendingTaskCompletions: number;
  pendingEvidenceReviews: number;
  unresolvedMeetingRequests: number;
  pendingAttendanceCorrections: number;
  pendingFinalSubmissions: number;
  approvedFinalSubmissions: number;
  activeInvitations: number;
  blockers: string[];
  canArchive: boolean;
}

export interface AdminDashboardResponse {
  scope: {
    sessionId: string | null;
    department: string | null;
    batch: string | null;
  };
  institution: {
    totalStudents: number;
    activeStudents: number;
    totalMentors: number;
    activeMentors: number;
    activeSessions: number;
    archivedSessions: number;
    draftSessions: number;
  };
  academic: {
    activeTeams: number;
    incompleteTeams: number;
    unassignedEligibleStudents: number;
    approvedProjects: number;
    pendingProjectReviews: number;
    officialTasksTotal: number;
    officialTasksCompleted: number;
    verifiedEvidence: number;
    attendancePresent: number;
    attendanceTotal: number;
    attendancePercent: number | null;
    finalSubmissionsPending: number;
    finalSubmissionsApproved: number;
    progressDistribution: {
      complete: number;
      provisional: number;
      unavailable: number;
    };
  };
}

export interface AdminMentorWorkloadItem {
  id: string;
  fullName: string;
  email: string;
  status: AccountStatus;
  department: string | null;
  designation: string;
  specialization: string;
  technicalExpertise: string[];
  assignedTeamsCount: number;
  assignedStudentsCount: number;
  teams: Array<{ id: string; name: string; state: string; sessionLabel: string; memberCount: number }>;
  pending: {
    projectProposals: number;
    projectModifications: number;
    taskProposals: number;
    taskCompletions: number;
    evidenceReviews: number;
    meetingRequests: number;
    attendanceCorrections: number;
    finalSubmissions: number;
  };
  totalPending: number;
}

export interface AdminAuditEventItem {
  id: string;
  action: string;
  entityType: string | null;
  entityId: string | null;
  reason: string | null;
  details: Record<string, unknown> | null;
  createdAt: string;
  actorId: string | null;
  actorName: string | null;
  actorRole: Role | null;
  targetName: string | null;
}

export interface AdminAuditLogsResponse {
  items: AdminAuditEventItem[];
  total: number;
  page: number;
  pageSize: number;
  hasNext: boolean;
  facets: {
    actions: string[];
    entityTypes: string[];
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

export type NotificationCategory = 'team' | 'student_requests' | 'account' | 'academic_updates' | 'project' | 'task' | 'evidence' | 'milestone' | 'meeting' | 'final_submission' | 'announcement' | 'task_instruction' | 'document_request';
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
  state: 'forming' | 'approved' | 'rejected' | 'disbanded';
  department: string;
  division?: string | null;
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
    division?: string | null;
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
  division?: string | null;
  sessionId?: string | null;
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
    divisions?: string[];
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
  objectives?: string;
  solution: string;
  technology: string;
  scope: string;
  outcomes?: string;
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

export type TaskStage = 'todo' | 'in_progress' | 'in_review' | 'completed';
export type OfficialTaskState = TaskStage | 'cancelled';
export type TaskPriority = 'low' | 'normal' | 'high' | 'urgent';
export type TaskProposalState = 'draft' | 'submitted' | 'corrections' | 'rejected' | 'certified' | 'cancelled';

export interface TaskOwner {
  id: string;
  share: number;
}

export interface TaskBody {
  title: string;
  description: string;
  outcome: string;
  effort: string;
  deliverables: string;
  evidence: string;
  priority: TaskPriority;
  start: string;
  due: string;
  points: number;
  owners: TaskOwner[];
  dependencies: string[];
}

export interface TaskSubtask {
  id: string;
  taskId: string;
  title: string;
  completed: boolean;
  position: number;
  createdByName: string;
  completedByName: string | null;
  completedAt: string | null;
  createdAt: string;
}

export interface TaskComment {
  id: string;
  taskId: string;
  authorId: string;
  authorName: string;
  authorRole: Role;
  body: string;
  createdAt: string;
}

export interface TaskCompletionReviewItem {
  id: string;
  taskId: string;
  action: 'submitted' | 'certified' | 'corrections' | 'reopened';
  actorName: string;
  summary: string | null;
  feedback: string | null;
  createdAt: string;
  selectedEvidence?: Array<{
    versionId: string;
    evidenceId: string;
    title: string;
    number: number;
    category: EvidenceCategory;
    decision: 'verified' | 'corrections' | 'rejected' | null;
    currentlyEligible: boolean;
    requiresReverification: boolean;
    submittedByName: string;
  }>;
}

export interface OfficialTask {
  id: string;
  project_id: string;
  certification: string;
  completion_certification: string | null;
  state: OfficialTaskState;
  position: number;
  revision: number;
  milestone_id: string | null;
  origin: 'student_proposal' | 'mentor_assigned';
  originator_name: string | null;
  body: TaskBody;
  taskOwners: TaskOwner[];
  evidenceOwners: TaskOwner[];
  requiresEvidence: boolean;
  reviewer: string;
  reviewer_name: string;
  certified_at: string;
  blocked: string[];
  overdue: boolean;
  needs_reassignment: boolean;
  completion_summary: string | null;
  completion_submitted_by_name: string | null;
  completion_submitted_at: string | null;
  completion_feedback: string | null;
  completion_reviewed_by_name: string | null;
  completion_reviewed_at: string | null;
  completion_certified_at: string | null;
  completionReviews: TaskCompletionReviewItem[];
  subtasks: TaskSubtask[];
  comments: TaskComment[];
  cancelled_at: string | null;
  cancelled_by_name: string | null;
  cancel_reason: string | null;
  reopened_at: string | null;
  reopened_by_name: string | null;
  reopen_reason: string | null;
}

export interface TaskProposal {
  id: string;
  project_id: string;
  target_id: string | null;
  state: TaskProposalState;
  revision: number;
  draft: TaskBody;
  author: string;
  author_name: string;
  updated_at: string;
}

export interface TaskVersion {
  id: string;
  proposal_id: string;
  revision: number;
  body: TaskBody;
  actor: string;
  actor_name: string;
  parent_version_id: string | null;
  is_mentor_modified: boolean;
  change_summary: string | null;
  created_at: string;
  decision: 'certified' | 'rejected' | 'corrections' | null;
  reason: string | null;
  certified: TaskBody | null;
  reviewer: string | null;
  reviewer_name: string | null;
  decided_at: string | null;
}

export interface PersonalTodo {
  id: string;
  title: string;
  description: string;
  due_date: string | null;
  priority: TaskPriority;
  completed: boolean;
  revision: number;
}

export interface TaskActivityEvent {
  kind: string;
  summary: string;
  reason: string | null;
  details: Record<string, unknown>;
  created_at: string;
  actor: string;
}

export interface TaskProjectSummary {
  id: string;
  projectCode: string;
  title: string;
  team: string;
  groupNumber: string | null;
  session: string;
  department: string;
  mentorName: string;
  total: number;
  completed: number;
  inReview: number;
  pending: number;
  changes: number;
  corrections: number;
  overdue: number;
  blocked: number;
  cancelled: number;
  needsReassignment: number;
  assigned: number;
  myCompleted: number;
  upcoming: Array<{ id: string; title: string; due: string; state: OfficialTaskState }>;
  activity: Array<{ summary: string; created_at: string }>;
}

export interface TaskWorkspace {
  id: string;
  projectCode: string;
  title: string;
  teamId: string;
  team: string;
  groupNumber: string | null;
  sessionLabel: string;
  department: string;
  mentorName: string;
  members: Array<{ id: string; name: string; enrollment: string | null; isLeader: boolean }>;
  tasks: OfficialTask[];
  evidenceItems?: EvidenceItem[];
  proposals: TaskProposal[];
  todos: PersonalTodo[];
  history: TaskActivityEvent[];
  versions: TaskVersion[];
  actor: string;
  role: Role;
  readiness: {
    isReady: boolean;
    blockers: string[];
    memberCount: number;
  };
}

export interface AdminTasksMonitoringResponse {
  stats: {
    approvedProjects: number;
    totalCertified: number;
    todo: number;
    inProgress: number;
    inReview: number;
    completed: number;
    cancelled: number;
    overdue: number;
    blocked: number;
    pendingProposals: number;
    pendingChanges: number;
  };
  items: TaskProjectSummary[];
  facets: {
    mentors: Array<{ id: string; fullName: string }>;
    departments: string[];
    sessions: AcademicSessionOption[];
  };
}

export interface MentorDashboardResponse {
  pendingProposalReviews: number;
  pendingCompletionReviews: number;
  approvedActiveTasks: number;
  overdueTasks?: number;
  tasksRequiringReassignment: number;
  pendingProjectReviews: number;
  pendingProjectProposalReviews?: number;
  pendingProjectModificationReviews?: number;
  totalTeams: number;
  pendingEvidenceReviews?: number;
  evidenceRequiringReverification?: number;
  recentlyVerifiedEvidence?: number;
  evidenceCorrectionsAwaitingResubmission?: number;
  activeMilestones?: number;
  overdueMilestones?: number;
  pendingMilestoneProposals?: number;
  pendingMilestoneModifications?: number;
  pendingMilestoneExtensions?: number;
  pendingMilestoneCompletions?: number;
  milestonesRequiringReassessment?: number;
  upcomingMeetings?: number;
  todaysMeetings?: number;
  pendingMeetingRequests?: number;
  meetingsAwaitingAttendance?: number;
  pendingAttendanceCorrections?: number;
  recentCompletedMeetings?: number;
  teamAttendancePercent?: number | null;
  finalSubmissionsPending?: number;
  finalSubmissionsCorrections?: number;
  finalSubmissionsApproved?: number;
  assignedTeamsProgress?: Array<{
    teamId: string;
    teamName: string;
    projectTitle: string | null;
    stage: StudentStage;
    overallPercent: number | null;
    partialEarned: number | null;
    assessableWeight: number;
    calculationState: 'complete' | 'provisional' | 'unavailable';
    taskPercent: number | null;
    evidencePercent: number | null;
    attendancePercent: number | null;
    attentionCount: number;
  }>;
  otherTeamsProgress?: OtherTeamProgressItem[];
}

export const EVIDENCE_CATEGORIES = [
  'Source Code',
  'UI / UX Design',
  'Documentation',
  'Testing',
  'Research',
  'Database',
  'Deployment',
  'Other',
] as const;

export type EvidenceCategory = (typeof EVIDENCE_CATEGORIES)[number];
export type EvidenceKind = 'individual' | 'collaborative';
export type EvidenceState = 'draft' | 'submitted' | 'corrections' | 'verified' | 'rejected';

export interface EvidenceFileItem {
  id: string;
  evidenceId: string;
  filename: string;
  contentType: string;
  bytes: number;
  checksum: string;
  uploaderName: string;
  createdAt: string;
  readyAt: string | null;
}

export interface EvidenceVersionItem {
  id: string;
  evidenceId: string;
  taskId: string;
  number: number;
  taskCertification: string;
  taskRevision: number;
  body: {
    title: string;
    description: string;
    category: EvidenceCategory;
    kind: EvidenceKind;
    contributors: Array<{ id: string; name: string }>;
    links: string[];
  };
  submittedBy: string;
  submittedByName: string;
  submittedAt: string;
  decision: 'verified' | 'corrections' | 'rejected' | null;
  reason: string | null;
  feedback: string | null;
  reviewerName: string | null;
  reviewedAt: string | null;
  currentlyEligible: boolean;
  requiresReverification: boolean;
  files: EvidenceFileItem[];
}

export interface EvidenceItem {
  id: string;
  taskId: string;
  taskTitle: string;
  taskState: OfficialTaskState;
  taskCertification: string;
  projectId: string;
  projectCode: string | null;
  projectTitle: string;
  teamId: string;
  teamName: string;
  sessionLabel: string;
  department: string;
  mentorName: string;
  creatorId: string;
  creatorName: string;
  kind: EvidenceKind;
  category: EvidenceCategory;
  title: string;
  description: string;
  contributors: Array<{ id: string; name: string }>;
  links: string[];
  state: EvidenceState;
  revision: number;
  lastVersion: number;
  currentlyEligible: boolean;
  requiresReverification: boolean;
  latestDecision: 'verified' | 'corrections' | 'rejected' | null;
  latestFeedback: string | null;
  latestReason: string | null;
  updatedByName: string;
  updatedAt: string;
  draftFiles: EvidenceFileItem[];
  versions: EvidenceVersionItem[];
}

export interface EvidenceListResponse {
  items: EvidenceItem[];
  total: number;
  page: number;
  pageSize: number;
  hasNext: boolean;
}

export interface AdminEvidenceMonitoringResponse {
  stats: {
    submitted: number;
    pendingReviews: number;
    verified: number;
    correctionsRequired: number;
    rejected: number;
    currentlyEligible: number;
    requiresReverification: number;
  };
  items: EvidenceItem[];
  total: number;
  page: number;
  pageSize: number;
  hasNext: boolean;
  facets: {
    mentors: Array<{ id: string; fullName: string }>;
    departments: string[];
    sessions: AcademicSessionOption[];
  };
}

export type MilestoneProposalState = 'draft' | 'submitted' | 'corrections' | 'approved' | 'rejected' | 'cancelled';
export type MilestoneState = 'upcoming' | 'in_progress' | 'in_review' | 'corrections' | 'completed' | 'reopened';

export interface MilestoneBody {
  title: string;
  description: string;
  outcomes: string;
  startsOn: string;
  dueOn: string;
  position: number;
  taskIds: string[];
  dependencyIds: string[];
}

export interface MilestoneLinkedTask {
  id: string;
  title: string;
  state: OfficialTaskState;
  points: number;
  dueOn: string | null;
  certification: string;
  completionCertification: string | null;
  evidenceEligible: boolean;
  evidenceCount: number;
  verifiedEvidenceCount: number;
}

export interface MilestonePrerequisite {
  id: string;
  title: string;
  state: MilestoneState;
  needsReassessment: boolean;
  dueOn: string | null;
}

export interface MilestoneCompletionSubmission {
  id: string;
  milestoneId: string;
  approvedVersionId: string;
  submittedBy: string;
  submittedByName: string;
  summary: string;
  outcomesAchieved: string;
  limitations: string;
  taskCertifications: Array<{ taskId: string; title: string; points: number; certification: string; completionCertification: string | null }>;
  evidenceVersions: Array<{ versionId: string; evidenceId: string; title: string; number: number; decision: string | null }>;
  submittedAt: string;
  decision: 'approved' | 'corrections' | null;
  feedback: string | null;
  reviewerName: string | null;
  reviewedAt: string | null;
}

export interface MilestoneExtensionRequest {
  id: string;
  milestoneId: string;
  milestoneTitle: string;
  currentDueOn: string | null;
  requestedDueOn: string;
  approvedDueOn: string | null;
  reason: string;
  state: 'pending' | 'approved' | 'corrections' | 'rejected';
  requestedByName: string;
  reviewedByName: string | null;
  decisionReason: string | null;
  createdAt: string;
  reviewedAt: string | null;
}

export interface MilestoneProposalVersion {
  id: string;
  proposalId: string;
  revision: number;
  body: MilestoneBody;
  actorName: string;
  parentVersionId: string | null;
  isMentorModified: boolean;
  changeSummary: string | null;
  createdAt: string;
  decision: 'approved' | 'corrections' | 'rejected' | null;
  reason: string | null;
  reviewerName: string | null;
  decidedAt: string | null;
}

export interface MilestoneProposal {
  id: string;
  projectId: string;
  targetMilestoneId: string | null;
  origin: 'student_proposal' | 'mentor_created';
  state: MilestoneProposalState;
  revision: number;
  draft: MilestoneBody;
  reason: string | null;
  authorId: string;
  authorName: string;
  updatedAt: string;
  versions: MilestoneProposalVersion[];
}

export interface OfficialMilestone {
  id: string;
  projectId: string;
  approvedVersionId: string;
  origin: 'student_proposal' | 'mentor_created';
  originatorName: string;
  title: string;
  description: string;
  outcomes: string;
  startsOn: string | null;
  dueOn: string | null;
  position: number;
  state: MilestoneState;
  needsReassessment: boolean;
  revision: number;
  totalPoints: number;
  certifiedPoints: number;
  progressPercent: number | null;
  taskCount: number;
  certifiedTaskCount: number;
  overdue: boolean;
  blocked: boolean;
  readyForCompletion: boolean;
  tasks: MilestoneLinkedTask[];
  prerequisites: MilestonePrerequisite[];
  completions: MilestoneCompletionSubmission[];
  extensions: MilestoneExtensionRequest[];
  versions: MilestoneProposalVersion[];
  completedAt: string | null;
  completedByName: string | null;
  reopenedAt: string | null;
  reopenedByName: string | null;
  reopenReason: string | null;
}

export interface MilestoneProjectSummary {
  id: string;
  projectCode: string | null;
  title: string;
  team: string;
  groupNumber: string | null;
  session: string;
  department: string;
  mentorName: string;
  totalMilestones: number;
  completedMilestones: number;
  inReviewMilestones: number;
  pendingProposals: number;
  pendingExtensions: number;
  overdueMilestones: number;
  needsReassessment: number;
}

export interface MilestoneWorkspace {
  id: string;
  projectCode: string | null;
  title: string;
  teamId: string;
  team: string;
  groupNumber: string | null;
  sessionLabel: string;
  department: string;
  mentorName: string;
  isLeader: boolean;
  institutionDate: string;
  readiness: { isReady: boolean; blockers: string[]; memberCount: number };
  milestones: OfficialMilestone[];
  proposals: MilestoneProposal[];
  availableTasks: Array<{ id: string; title: string; state: OfficialTaskState; points: number; milestoneId: string | null }>;
  pendingTaskProposals: Array<{ id: string; title: string; state: string; milestoneId: string | null }>;
  linkHistory: Array<{ id: string; milestoneId: string; action: string; reason: string | null; actorName: string; createdAt: string }>;
  history: Array<{ kind: string; summary: string; reason: string | null; actor: string; createdAt: string; details: Record<string, unknown> }>;
  role: Role;
  actor: string;
}

export interface AdminMilestonesMonitoringResponse {
  stats: {
    totalMilestones: number;
    upcoming: number;
    inProgress: number;
    completed: number;
    pendingCompletionReviews: number;
    overdue: number;
    blocked: number;
    pendingProposals: number;
    pendingExtensions: number;
    needsReassessment: number;
  };
  items: Array<
    OfficialMilestone & {
      projectCode: string | null;
      projectTitle: string;
      teamName: string;
      mentorName: string;
      department: string;
      sessionLabel: string;
      pendingExtension: boolean;
    }
  >;
  total: number;
  page: number;
  pageSize: number;
  hasNext: boolean;
  facets: {
    mentors: Array<{ id: string; fullName: string }>;
    departments: string[];
    sessions: AcademicSessionOption[];
  };
}

export type MeetingMode = 'online' | 'offline';
export type MeetingState = 'scheduled' | 'completed' | 'cancelled';
export type MeetingRequestState = 'pending' | 'corrections' | 'approved' | 'rejected' | 'cancelled';
export type AttendanceStatus = 'present' | 'absent';
export type AttendanceDisplayStatus = AttendanceStatus | 'unrecorded';

export interface MeetingParticipant {
  studentId: string;
  name: string;
  enrollment: string | null;
  rollNumber: string | null;
  hasAvatar?: boolean;
  removedAt: string | null;
  removedReason: string | null;
  attendanceStatus: AttendanceDisplayStatus;
  remarks: string;
  recordedAt: string | null;
  recorderName: string | null;
  attendanceRevision: number | null;
}

export interface MeetingActionItem {
  id: string;
  meetingId: string;
  title: string;
  description: string;
  assigneeIds: string[];
  assigneeNames: string[];
  dueOn: string | null;
  milestoneId: string | null;
  milestoneTitle: string | null;
  taskProposalId: string | null;
  taskProposalState: string | null;
  officialTaskId: string | null;
  officialTaskState: string | null;
  createdByName: string;
  createdAt: string;
}

export interface MeetingJournalVersion {
  id: string;
  version: number;
  discussionSummary: string;
  mentorFeedback: string;
  decisionsMade: string;
  nextMeetingSuggestion: string;
  changeReason: string;
  actorName: string;
  createdAt: string;
}

export interface MeetingJournal {
  id: string;
  version: number;
  discussionSummary: string;
  mentorFeedback: string;
  decisionsMade: string;
  nextMeetingSuggestion: string;
  authorName: string;
  updatedAt: string;
  versions: MeetingJournalVersion[];
}

export interface MeetingAttachment {
  id: string;
  meetingId: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  uploadedByName: string;
  createdAt: string;
}

export interface AttendanceCorrectionRequest {
  id: string;
  meetingId: string;
  meetingTitle?: string;
  studentId: string;
  studentName: string;
  previousStatus: AttendanceStatus;
  requestedStatus: AttendanceStatus;
  attendanceRevision: number;
  reason: string;
  state: 'pending' | 'approved' | 'rejected';
  reviewerName: string | null;
  decisionReason: string | null;
  createdAt: string;
  decidedAt: string | null;
}

export interface AttendanceHistoryItem {
  id: string;
  meetingId: string;
  studentId: string;
  studentName: string;
  previousStatus: AttendanceStatus | null;
  newStatus: AttendanceStatus;
  actorName: string;
  reason: string;
  remarks: string;
  createdAt: string;
}

export interface MeetingScheduleHistoryItem {
  id: string;
  changeType: string;
  beforeValue: Record<string, unknown> | null;
  afterValue: Record<string, unknown> | null;
  reason: string;
  actorName: string;
  createdAt: string;
}

export interface MeetingReportProposedTask {
  clientKey: string;
  title: string;
  description: string;
  assigneeIds: string[];
  assigneeNames?: string[];
  points?: number | null;
}

export interface MeetingReportVersionItem {
  id: string;
  version: number;
  actorName: string;
  action: 'submitted' | 'minor_edit' | 'changes_requested' | 'approved';
  feedback: string | null;
  createdAt: string;
}

export interface MeetingReportItem {
  id: string;
  meetingId: string;
  authorId: string;
  authorName: string;
  state: 'draft' | 'submitted' | 'changes_requested' | 'approved';
  revision: number;
  accomplishedTaskIds: string[];
  proposedTasks: MeetingReportProposedTask[];
  meetingNotes: string;
  mentorFeedback: string | null;
  reviewedByName: string | null;
  reviewedAt: string | null;
  approvedTaskIds: string[];
  versions: MeetingReportVersionItem[];
  updatedAt: string;
}

export interface OfficialMeeting {
  id: string;
  sessionId: string;
  teamId: string;
  teamName: string;
  projectId: string | null;
  projectTitle: string | null;
  milestoneId: string | null;
  milestoneTitle: string | null;
  milestoneProgressPercent: number | null;
  requestId: string | null;
  origin: 'mentor_created' | 'student_requested';
  organizerName: string;
  mentorId: string;
  mentorName: string;
  title: string;
  agenda: string;
  instructions: string;
  mode: MeetingMode;
  venue: string;
  startsAt: string;
  endsAt: string;
  dateIst: string;
  startTimeIst: string;
  durationMinutes: number;
  state: MeetingState;
  upcoming: boolean;
  pastDue: boolean;
  attendancePending: boolean;
  cancellationReason: string | null;
  cancelledByName: string | null;
  cancelledAt: string | null;
  completedByName: string | null;
  completedAt: string | null;
  attendanceFinalizedAt: string | null;
  completionDescription: string | null;
  verificationStatus: 'confirmed' | 'awaiting_verification' | 'verified' | 'legacy' | 'cancelled';
  verificationProgress: {
    submitted: number;
    total: number;
  };
  mySummarySubmitted: boolean;
  canSubmitSummary: boolean;
  studentSummaries: Array<{
    id: string;
    studentId: string;
    studentName: string;
    role: 'student';
    description: string;
    submittedAt: string;
    attendanceStatus: AttendanceStatus | null;
  }>;
  pendingSummaryStudentNames: string[];
  outcome: 'held' | 'not_held' | null;
  authorizedReporterId: string | null;
  authorizedReporterName: string | null;
  nextMeetingId: string | null;
  canEditReport: boolean;
  report: MeetingReportItem | null;
  revision: number;
  participants: MeetingParticipant[];
  presentCount: number;
  absentCount: number;
  unrecordedCount: number;
  journal: MeetingJournal | null;
  myNote: string | null;
  actionItems: MeetingActionItem[];
  attachments: MeetingAttachment[];
  correctionRequests: AttendanceCorrectionRequest[];
  attendanceHistory: AttendanceHistoryItem[];
  scheduleHistory: MeetingScheduleHistoryItem[];
}

export interface MeetingRequest {
  id: string;
  teamId: string;
  teamName: string;
  projectId: string | null;
  projectTitle: string | null;
  milestoneId: string | null;
  milestoneTitle: string | null;
  requestedBy: string;
  requestedByName: string;
  scope: 'individual' | 'team';
  state: MeetingRequestState;
  revision: number;
  title: string;
  agenda: string;
  reason?: string;
  meetingDate: string | null;
  startTime: string | null;
  durationMinutes: number | null;
  mode: MeetingMode | null;
  venue: string;
  instructions: string;
  participantIds: string[];
  feedback: string | null;
  reviewedByName: string | null;
  reviewedAt: string | null;
  officialMeetingId: string | null;
  createdAt: string;
  updatedAt: string;
  revisions: Array<{
    id: string;
    revision: number;
    body: Record<string, unknown>;
    actorName: string;
    decision: string | null;
    reason: string | null;
    isMentorModified: boolean;
    createdAt: string;
  }>;
}

export interface AttendanceSummaryMetrics {
  present: number;
  absent: number;
  eligible: number;
  unrecorded: number;
  percent: number | null;
}

export interface MeetingsWorkspace {
  role: Role;
  actor: string;
  institutionDate: string;
  teams: Array<{
    id: string;
    name: string;
    leaderId?: string | null;
    mentorId: string;
    mentorName: string;
    sessionId: string;
    sessionLabel: string;
    projectId: string | null;
    projectTitle: string | null;
    projectApproved: boolean;
    members: Array<{ id: string; name: string; enrollment: string | null; rollNumber: string | null }>;
    milestones: Array<{ id: string; title: string; projectId: string; progressPercent: number | null }>;
    projectTasks?: Array<{
      id: string;
      title: string;
      state: string;
      points: number;
      dueOn: string | null;
      assigneeNames: string[];
    }>;
  }>;
  meetings: OfficialMeeting[];
  requests: MeetingRequest[];
  personalAttendance: AttendanceSummaryMetrics | null;
  teamAttendanceSummary: AttendanceSummaryMetrics;
  studentAttendanceBreakdown: Array<{
    studentId: string;
    studentName: string;
    teamId: string;
    teamName: string;
    present: number;
    absent: number;
    eligible: number;
    unrecorded: number;
    percent: number | null;
  }>;
  pendingCorrectionRequests: AttendanceCorrectionRequest[];
}

export interface AdminMeetingsMonitoringResponse {
  stats: {
    totalMeetings: number;
    scheduled: number;
    completed: number;
    cancelled: number;
    attendanceFinalized: number;
    attendancePending: number;
    pendingRequests: number;
    pendingCorrections: number;
    totalPresent: number;
    totalAbsent: number;
    institutionAttendancePercent: number | null;
  };
  items: Array<{
    id: string;
    title: string;
    teamId: string;
    teamName: string;
    projectId: string | null;
    projectTitle: string | null;
    mentorName: string;
    department: string;
    sessionLabel: string;
    startsAt: string;
    endsAt: string;
    dateIst: string;
    startTimeIst: string;
    mode: MeetingMode;
    state: MeetingState;
    expectedCount: number;
    presentCount: number;
    absentCount: number;
    unrecordedCount: number;
    attendancePending: boolean;
    teamAttendancePercent: number | null;
    verificationStatus: 'confirmed' | 'awaiting_verification' | 'verified' | 'legacy' | 'cancelled';
    verificationProgress: {
      submitted: number;
      total: number;
    };
    completionDescription: string | null;
    studentSummaries: Array<{
      id: string;
      studentId: string;
      studentName: string;
      role: 'student';
      description: string;
      submittedAt: string;
      attendanceStatus: AttendanceStatus | null;
    }>;
  }>;
  total: number;
  page: number;
  pageSize: number;
  hasNext: boolean;
  facets: {
    mentors: Array<{ id: string; fullName: string }>;
    departments: string[];
    sessions: AcademicSessionOption[];
  };
}

export interface ProgressCalculationComponent {
  earned: number;
  possible: number;
  percent: number | null;
  weight: number;
  weightedEarned: number | null;
  available: boolean;
}

export interface AuthoritativeProgressResult {
  calculationVersion: string;
  calculatedAt: string;
  overallPercent: number | null;
  calculationState: 'complete' | 'provisional' | 'unavailable';
  earnedAvailablePoints: number;
  assessableWeight: number;
  missingComponents: Array<'task' | 'evidence' | 'attendance'>;
  components: {
    task: ProgressCalculationComponent;
    evidence: ProgressCalculationComponent;
    attendance: ProgressCalculationComponent;
  };
  counts: {
    assignedTasks: number;
    certifiedTasks: number;
    unapprovedProposals: number;
    pendingTaskReviews: number;
    overdueTasks: number;
    unresolvedReassignments: number;
    pendingEvidence: number;
    reverificationEvidence: number;
    presentMeetings: number;
    absentMeetings: number;
    unrecordedMeetings: number;
    pendingCorrections: number;
  };
  provisionalNotice: string;
}

export interface OtherTeamProgressItem {
  teamId: string;
  teamName: string;
  projectTitle: string | null;
  overallPercent: number | null;
  partialEarned: number | null;
  assessableWeight: number;
  calculationState: 'complete' | 'provisional' | 'unavailable';
}

export interface TeammateProgressSummary {
  studentId: string;
  name: string;
  responsibilities: string[];
  overallPercent: number | null;
  partialEarned: number | null;
  assessableWeight: number;
  calculationState: 'complete' | 'provisional' | 'unavailable';
  taskPercent: number | null;
  evidencePercent: number | null;
  attendancePercent: number | null;
  assignedTasks: number;
  certifiedTasks: number;
  allocatedPoints: number;
  earnedTaskPoints: number;
  earnedEvidencePoints: number;
  attentionReasons?: string[];
}

export interface ProgressSnapshotItem {
  id: string;
  scope: 'individual' | 'team';
  studentId: string | null;
  calculationVersion: string;
  triggerEvent: string;
  overallPercent: number | null;
  partialEarned: number | null;
  assessableWeight: number;
  calculationState: 'complete' | 'provisional' | 'unavailable';
  taskPercent: number | null;
  evidencePercent: number | null;
  attendancePercent: number | null;
  recordedAt: string;
}

export interface ProgressTaskDetailRow {
  taskId: string;
  title: string;
  state: OfficialTaskState;
  points: number;
  contributionShare: number;
  allocatedPoints: number;
  earnedTaskPoints: number;
  earnedEvidencePoints: number;
  certified: boolean;
  evidenceEligible: boolean;
  dueOn: string | null;
  overdue: boolean;
  needsReassignment: boolean;
}

export interface ProgressWorkspaceTeamDetail {
  teamId: string;
  teamName: string;
  sessionLabel: string;
  department: string;
  mentorName: string;
  projectId: string | null;
  projectTitle: string | null;
  stage: StudentStage;
  milestoneSummary?: {
    total: number;
    completed: number;
    currentTitle: string | null;
    currentProgressPercent: number | null;
  } | null;
  teamProgress: AuthoritativeProgressResult;
  teammates: TeammateProgressSummary[];
  teamHistory: ProgressSnapshotItem[];
  taskDetails?: ProgressTaskDetailRow[];
}

export interface ProgressWorkspace {
  role: Role;
  actor: string;
  calculationVersion: string;
  weights: { task: number; evidence: number; attendance: number };
  individual: AuthoritativeProgressResult | null;
  individualHistory: ProgressSnapshotItem[];
  individualTasks: ProgressTaskDetailRow[];
  teamDetail: ProgressWorkspaceTeamDetail | null;
  assignedTeams: ProgressWorkspaceTeamDetail[];
  otherTeamsProgress: OtherTeamProgressItem[];
}

export interface AdminProgressMonitoringResponse {
  calculationVersion: string;
  stats: {
    totalTeams: number;
    completeTeams: number;
    provisionalTeams: number;
    unavailableTeams: number;
    totalOfficialTaskPoints: number;
    totalCertifiedTaskPoints: number;
    totalEarnedEvidencePoints: number;
    totalPresentRecords: number;
    totalAbsentRecords: number;
  };
  items: Array<{
    teamId: string;
    teamName: string;
    projectId: string | null;
    projectTitle: string | null;
    mentorName: string;
    department: string;
    sessionLabel: string;
    stage: StudentStage;
    overallPercent: number | null;
    partialEarned: number | null;
    assessableWeight: number;
    calculationState: 'complete' | 'provisional' | 'unavailable';
    taskPercent: number | null;
    evidencePercent: number | null;
    attendancePercent: number | null;
    taskEarned: number;
    taskPossible: number;
    evidenceEarned: number;
    evidencePossible: number;
    presentCount: number;
    absentCount: number;
  }>;
  otherTeamsProgress: OtherTeamProgressItem[];
  total: number;
  page: number;
  pageSize: number;
  hasNext: boolean;
  facets: {
    mentors: Array<{ id: string; fullName: string }>;
    departments: string[];
    sessions: AcademicSessionOption[];
  };
}

export type FinalSubmissionState = 'draft' | 'submitted' | 'corrections' | 'approved';

export interface FinalSubmissionRequirement {
  id: string;
  reqKey: string | null;
  name: string;
  instructions: string;
  kind: 'file' | 'link';
  acceptedFormats: string[];
  isDefault: boolean;
  isRequired: boolean;
  retiredAt: string | null;
  position: number;
  createdAt: string;
  updatedAt: string;
}

export interface FinalSubmissionFile {
  id: string;
  requirementId: string | null;
  filename: string;
  contentType: string;
  bytes: number;
  checksum: string;
  uploaderId: string;
  uploaderName: string;
  inDraft: boolean;
  createdAt: string;
}

export interface FinalSubmissionVersion {
  id: string;
  versionNumber: number;
  submittedBy: string;
  submittedByName: string;
  submittedAt: string;
  projectSnapshot: {
    projectId: string;
    projectCode: string;
    projectTitle: string;
    projectDomain: string;
    teamId: string;
    teamName: string;
    groupNumber: string | null;
    mentorName: string | null;
    members: Array<{ id: string; name: string; isLeader: boolean }>;
  };
  summary: string;
  repositoryUrl: string;
  demoUrl: string;
  videoUrl: string;
  requirementsSnapshot: Array<{
    id: string;
    reqKey: string | null;
    name: string;
    instructions: string;
    kind: 'file' | 'link';
    acceptedFormats: string[];
    isDefault: boolean;
    isRequired: boolean;
  }>;
  progressSnapshot: {
    modelVersion?: string;
    capturedAt?: string;
    teamProgress?: AuthoritativeProgressResult;
    teammates?: Array<{
      studentId: string;
      name: string;
      overallPercent: number | null;
      taskPercent: number | null;
      evidencePercent: number | null;
      attendancePercent: number | null;
      allocatedPoints: number;
      earnedTaskPoints: number;
      earnedEvidencePoints: number;
    }>;
  };
  reviewState: 'pending' | 'corrections' | 'approved';
  reviewId: string | null;
  reviewDecision: 'approved' | 'corrections' | null;
  reviewFeedback: string | null;
  reviewedAt: string | null;
  reviewedByName: string | null;
  files: Array<{
    id: string;
    filename: string;
    contentType: string;
    bytes: number;
    requirementId: string | null;
    requirementName: string;
    uploaderName: string;
  }>;
}

export interface FinalSubmissionWorkspace {
  project: {
    id: string;
    code: string;
    title: string;
    domain: string;
    abstract: string;
    teamId: string;
    teamName: string;
    groupNumber: string | null;
    mentorId: string | null;
    mentorName: string | null;
    sessionLabel: string;
    department: string;
    leaderId: string | null;
  };
  members: Array<{ id: string; name: string; email: string; isLeader: boolean; responsibilities: string[] }>;
  submission: {
    id: string;
    state: FinalSubmissionState;
    latestVersionId: string | null;
    approvedVersionId: string | null;
    latestVersionNumber: number | null;
    approvedVersionNumber: number | null;
    hasPendingVersion: boolean;
  };
  draft: {
    revision: number;
    summary: string;
    repositoryUrl: string;
    demoUrl: string;
    videoUrl: string;
    updatedBy: string | null;
    updatedByName: string | null;
    updatedAt: string | null;
    files: FinalSubmissionFile[];
  };
  requirements: FinalSubmissionRequirement[];
  readiness: {
    totalRequired: number;
    completedRequired: number;
    missingRequired: Array<{ id: string; name: string; kind: 'file' | 'link' }>;
    optionalAttachedCount: number;
    readyToSubmit: boolean;
  };
  versions: FinalSubmissionVersion[];
  approvedVersion: FinalSubmissionVersion | null;
  pendingVersion: FinalSubmissionVersion | null;
  liveProgress: {
    teamProgress: AuthoritativeProgressResult;
    teammates: Array<{
      studentId: string;
      name: string;
      overallPercent: number | null;
      taskPercent: number | null;
      evidencePercent: number | null;
      attendancePercent: number | null;
    }>;
  } | null;
  permissions: {
    canEditDraft: boolean;
    canSubmit: boolean;
    canReview: boolean;
    canManageRequirements: boolean;
    readOnly: boolean;
  };
}

export interface FinalSubmissionProjectSummary {
  projectId: string;
  projectCode: string;
  projectTitle: string;
  teamId: string;
  teamName: string;
  groupNumber: string | null;
  mentorName: string | null;
  submissionId: string | null;
  state: 'not_started' | FinalSubmissionState;
  latestVersionNumber: number | null;
  approvedVersionNumber: number | null;
  latestSubmittedAt: string | null;
  latestSubmittedByName: string | null;
}

export interface MentorFinalSubmissionsQueueResponse {
  stats: {
    totalProjects: number;
    pendingReview: number;
    correctionsRequired: number;
    approved: number;
  };
  items: Array<{
    projectId: string;
    projectCode: string;
    projectTitle: string;
    teamId: string;
    teamName: string;
    groupNumber: string | null;
    state: 'not_started' | FinalSubmissionState;
    latestVersionId: string | null;
    latestVersionNumber: number | null;
    latestReviewState: string | null;
    latestSubmittedAt: string | null;
    submittedByName: string | null;
    approvedVersionId: string | null;
    approvedVersionNumber: number | null;
    approvedAt: string | null;
  }>;
}

export interface AdminFinalSubmissionsMonitoringResponse {
  stats: {
    totalProjects: number;
    notStarted: number;
    draft: number;
    submitted: number;
    corrections: number;
    approved: number;
  };
  items: Array<{
    projectId: string;
    projectCode: string;
    projectTitle: string;
    teamId: string;
    teamName: string;
    groupNumber: string | null;
    mentorId: string | null;
    mentorName: string | null;
    sessionId: string;
    sessionLabel: string;
    department: string;
    state: 'not_started' | FinalSubmissionState;
    submissionId: string | null;
    versionCount: number;
    latestVersionNumber: number | null;
    latestSubmittedAt: string | null;
    latestSubmittedByName: string | null;
    approvedVersionNumber: number | null;
    approvedAt: string | null;
    requiredCount: number;
  }>;
}

export type CommunicationCategory =
  | 'general_announcement'
  | 'important_announcement'
  | 'task_instruction'
  | 'document_request'
  | 'institutional_message';

export type CommunicationTargetScope =
  | 'all_students'
  | 'all_mentors'
  | 'selected_students'
  | 'academic_session'
  | 'department'
  | 'division'
  | 'teams'
  | 'assigned_students'
  | 'assigned_teams';

export type CommunicationEmailStatus =
  | 'not_required'
  | 'pending'
  | 'sent'
  | 'failed'
  | 'unconfigured';

export interface CommunicationUploadItem {
  id: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  uploadedAt: string;
  studentId: string;
  studentName?: string;
}

export interface CommunicationInboxItem {
  broadcastId: string;
  deliveryId: string;
  category: CommunicationCategory;
  title: string;
  message: string;
  isImportant: boolean;
  externalLink: string | null;
  submissionInstructions: string | null;
  submissionDeadline: string | null;
  requiresAcknowledgement: boolean;
  requiresUpload: boolean;
  senderId: string;
  senderName: string;
  senderRole: 'admin' | 'mentor';
  readAt: string | null;
  acknowledgedAt: string | null;
  emailStatus: CommunicationEmailStatus;
  createdAt: string;
  uploads: CommunicationUploadItem[];
}

export interface CommunicationRecipientStatus {
  deliveryId: string;
  recipientId: string;
  recipientName: string;
  recipientRole: Role;
  department: string | null;
  division: string | null;
  readAt: string | null;
  acknowledgedAt: string | null;
  emailStatus: CommunicationEmailStatus;
  emailError: string | null;
  emailAttempts: number;
  uploads: CommunicationUploadItem[];
}

export interface CommunicationSentItem {
  id: string;
  category: CommunicationCategory;
  title: string;
  message: string;
  isImportant: boolean;
  externalLink: string | null;
  submissionInstructions: string | null;
  submissionDeadline: string | null;
  requiresAcknowledgement: boolean;
  requiresUpload: boolean;
  targetScope: CommunicationTargetScope;
  targetFilters: Record<string, unknown>;
  senderId: string;
  senderName: string;
  senderRole: 'admin' | 'mentor';
  createdAt: string;
  totalRecipients: number;
  readCount: number;
  acknowledgedCount: number;
  uploadedRecipientCount: number;
  emailSentCount: number;
  emailFailedCount: number;
  emailUnconfiguredCount: number;
  recipients: CommunicationRecipientStatus[];
}

export interface CommunicationAudienceOptions {
  sessions: Array<{ id: string; code: string; label: string; department: string }>;
  departments: string[];
  divisions: string[];
  teams: Array<{ id: string; name: string; groupNumber: string | null; department: string | null; division: string | null; sessionLabel: string }>;
  students: Array<{ id: string; fullName: string; enrollmentNumber: string | null; department: string | null; division: string | null; sessionId: string | null }>;
}

export interface CommunicationWorkspaceResponse {
  emailService: {
    configured: boolean;
    importantOnly: boolean;
  };
  inbox: CommunicationInboxItem[];
  sent: CommunicationSentItem[];
  audienceOptions: CommunicationAudienceOptions | null;
}

export type ApiEnvelope<T> =
  | { success: true; data: T }
  | { success: false; error: { code: string; message: string; details?: unknown } };
