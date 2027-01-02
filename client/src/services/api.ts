import { ApiError, createApi } from '../../../packages/api-client';
import type {
  AcademicClassificationsResponse,
  AcademicSessionOption,
  AdminAcademicSessionItem,
  AdminAuditHistoryResponse,
  AdminAuditLogsResponse,
  AdminDashboardResponse,
  AdminMentorWorkloadItem,
  AssignedMentorPublicProfile,
  EligibilityPreviewResponse,
  MentorProfileResponse,
  MentorTeamMonitoringDetail,
  SessionClosurePreviewResponse,
  AdminEvidenceMonitoringResponse,
  AdminFinalSubmissionsMonitoringResponse,
  AdminMeetingsMonitoringResponse,
  AdminMilestonesMonitoringResponse,
  AdminProgressMonitoringResponse,
  AdminProjectsMonitoringResponse,
  AdminTasksMonitoringResponse,
  AdminTeamsMonitoringResponse,
  AuditEvent,
  AuthoritativeProgressResult,
  CommunicationCategory,
  CommunicationTargetScope,
  CommunicationUploadItem,
  CommunicationWorkspaceResponse,
  DirectoryListResponse,
  DirectoryStudentItem,
  EvidenceItem,
  EvidenceListResponse,
  FinalSubmissionProjectSummary,
  FinalSubmissionWorkspace,
  HealthResponse,
  ImportResult,
  ImportRow,
  LeadershipWillingness,
  MeProfileResponse,
  MeetingsWorkspace,
  MentorDashboardResponse,
  MentorFinalSubmissionsQueueResponse,
  MentorProjectsResponse,
  MentorTeamDetail,
  MilestoneProjectSummary,
  MilestoneWorkspace,
  NewAccountInput,
  NotificationsResponse,
  OtherTeamProgressItem,
  Profile,
  ProgressSnapshotItem,
  ProgressTaskDetailRow,
  ProgressWorkspace,
  ProjectDetail,
  ProposalContent,
  ProvisionedAccount,
  SimilarityMatchItem,
  StudentDashboardResponse,
  StudentProjectWorkspaceResponse,
  StudentTeamWorkspaceResponse,
  TaskProjectSummary,
  TaskWorkspace,
  TeammateProfileDetail,
  UpdateStudentAcademicsInput,
  UpdateStudentProfileInput,
  UserPage,
} from '../../../packages/contracts';

const request = createApi('/api/v1');

export { ApiError };

export function messageFor(error: unknown): string {
  if (error instanceof ApiError) return error.message;
  if (error instanceof Error && error.message) return error.message;
  return 'Something went wrong. Please try again.';
}

export const api = {
  health: (signal?: AbortSignal) => request<HealthResponse>('/health', { signal }),
  session: (signal?: AbortSignal) => request<Profile>('/auth/session', { signal }),
  login: (email: string, password: string) =>
    request<Profile>('/auth/login', { method: 'POST', body: { email, password } }),
  logout: () => request<{ signedOut: boolean }>('/auth/logout', { method: 'POST' }),
  changePassword: (currentPassword: string, password: string) =>
    request<Profile>('/auth/password/change', {
      method: 'POST',
      body: { currentPassword, password },
    }),
  forgotPassword: (email: string) =>
    request<{ message: string }>('/auth/password/forgot', { method: 'POST', body: { email } }),
  resetPassword: (token: string, password: string) =>
    request<{ reset: boolean }>('/auth/password/reset', { method: 'POST', body: { token, password } }),

  adminSessions: (signal?: AbortSignal) => request<AcademicSessionOption[]>('/admin/sessions', { signal }),
  adminUsers: (params: URLSearchParams, signal?: AbortSignal) =>
    request<UserPage>(`/admin/users?${params.toString()}`, { signal }),
  adminCreateUser: (body: NewAccountInput) =>
    request<ProvisionedAccount>('/admin/users', { method: 'POST', body }),
  adminUpdateAcademics: (id: string, body: UpdateStudentAcademicsInput) =>
    request<Profile>(`/admin/users/${id}/academics`, { method: 'PATCH', body }),
  adminUpdateStatus: (id: string, status: 'active' | 'disabled', reason: string) =>
    request<Profile>(`/admin/users/${id}/status`, { method: 'PATCH', body: { status, reason } }),
  adminImportTemplateUrl: '/api/v1/admin/student-import/template',
  adminImportPreview: (csv: string) =>
    request<ImportRow[]>('/admin/student-import/preview', { method: 'POST', body: { csv } }),
  adminImportCommit: (csv: string) =>
    request<ImportResult>('/admin/student-import/commit', { method: 'POST', body: { csv } }),
  adminAudit: (signal?: AbortSignal) => request<AuditEvent[]>('/admin/audit', { signal }),
  adminTeamsMonitoring: (params: URLSearchParams, signal?: AbortSignal) =>
    request<AdminTeamsMonitoringResponse>(`/admin/teams?${params.toString()}`, { signal }),
  adminAuditHistory: (params: URLSearchParams, signal?: AbortSignal) =>
    request<AdminAuditHistoryResponse>(`/admin/audit/history?${params.toString()}`, { signal }),

  studentDashboard: (signal?: AbortSignal) => request<StudentDashboardResponse>('/student/dashboard', { signal }),
  getStudentTeam: (signal?: AbortSignal) => request<StudentTeamWorkspaceResponse>('/student/team', { signal }),
  studentSubmitTeamRequest: (body: {
    requestType: 'responsibility_change' | 'leave_team';
    requestedResponsibilities?: string[];
    reason: string;
  }) => request<{ id: string; status: string; createdAt: string }>('/student/team/requests', { method: 'POST', body }),
  studentTeammateProfile: (studentId: string, signal?: AbortSignal) =>
    request<TeammateProfileDetail>(`/student/team/members/${studentId}/profile`, { signal }),
  respondToInvitation: (
    invitationId: string,
    body: {
      decision: 'accepted' | 'declined';
      leadershipWillingness?: LeadershipWillingness;
      preferredResponsibilities?: string[];
    },
  ) => request<{ id: string; state: string }>(`/student/invitations/${invitationId}/respond`, { method: 'POST', body }),

  mentorDirectory: (params: URLSearchParams, signal?: AbortSignal) =>
    request<DirectoryListResponse>(`/mentor/directory?${params.toString()}`, { signal }),
  mentorStudentDetail: (id: string, signal?: AbortSignal) =>
    request<DirectoryStudentItem>(`/mentor/directory/${id}`, { signal }),
  mentorTeams: (signal?: AbortSignal) => request<MentorTeamDetail[]>('/mentor/teams', { signal }),
  mentorCreateTeam: (body: { sessionId: string; name: string; studentIds?: string[] }) =>
    request<MentorTeamDetail>('/mentor/teams', { method: 'POST', body }),
  mentorRenameTeam: (teamId: string, name: string) =>
    request<{ id: string; name: string }>(`/mentor/teams/${teamId}`, { method: 'PATCH', body: { name } }),
  mentorInviteStudent: (teamId: string, studentId: string) =>
    request<{ invited: boolean }>(`/mentor/teams/${teamId}/invitations`, { method: 'POST', body: { studentId } }),
  mentorManageInvitation: (teamId: string, studentId: string, operation: 'cancel' | 'resend' | 'remind') =>
    request<{ state: string; reminded?: boolean }>(`/mentor/teams/${teamId}/invitations/${studentId}`, {
      method: 'POST',
      body: { operation },
    }),
  mentorDecideTeamRequest: (teamId: string, requestId: string, decision: 'approved' | 'rejected', reason?: string) =>
    request<{ id: string; status: string }>(`/mentor/teams/${teamId}/requests/${requestId}/decide`, {
      method: 'POST',
      body: { decision, reason },
    }),
  mentorAppointLeader: (teamId: string, studentId: string) =>
    request<{ teamId: string; leaderId: string }>(`/mentor/teams/${teamId}/leader`, {
      method: 'POST',
      body: { studentId },
    }),
  mentorRemoveMember: (teamId: string, studentId: string, reason: string) =>
    request<{ removed: boolean; isIncomplete: boolean; remainingCount: number | null }>(
      `/mentor/teams/${teamId}/members/${studentId}/remove`,
      { method: 'POST', body: { reason } },
    ),
  mentorAssignResponsibilities: (teamId: string, studentId: string, responsibilities: string[]) =>
    request<{ teamId: string; studentId: string; responsibilities: string[] }>(
      `/mentor/teams/${teamId}/members/${studentId}/responsibilities`,
      { method: 'PUT', body: { responsibilities } },
    ),
  mentorFinalizeTeam: (teamId: string) =>
    request<{ id: string; name: string; groupNumber: string; state: string }>(`/mentor/teams/${teamId}/finalize`, {
      method: 'POST',
      body: {},
    }),

  getMyProfile: (signal?: AbortSignal) => request<MeProfileResponse>('/me/profile', { signal }),
  getNotifications: (params: URLSearchParams, signal?: AbortSignal) =>
    request<NotificationsResponse>(`/notifications?${params.toString()}`, { signal }),
  getUnreadNotificationCount: (signal?: AbortSignal) =>
    request<{ count: number }>('/notifications/unread-count', { signal }),
  markNotificationRead: (id: string) =>
    request<{ id: string; readAt: string }>(`/notifications/${id}/read`, { method: 'PATCH', body: {} }),
  markAllNotificationsRead: () =>
    request<{ updated: number }>('/notifications/read-all', { method: 'PATCH', body: {} }),
  getCommunicationWorkspace: (signal?: AbortSignal) =>
    request<CommunicationWorkspaceResponse>('/communications', { signal }),
  createCommunicationBroadcast: (body: {
    category: CommunicationCategory;
    title: string;
    message: string;
    isImportant?: boolean;
    externalLink?: string;
    submissionInstructions?: string;
    submissionDeadline?: string;
    requiresAcknowledgement?: boolean;
    requiresUpload?: boolean;
    targetScope: CommunicationTargetScope;
    targetFilters?: Record<string, unknown>;
  }) => request<{ id: string; recipientCount: number; isImportant: boolean }>('/communications', { method: 'POST', body }),
  markCommunicationRead: (broadcastId: string) =>
    request<{ id: string; readAt: string }>(`/communications/${broadcastId}/read`, { method: 'POST', body: {} }),
  acknowledgeCommunication: (broadcastId: string) =>
    request<{ id: string; readAt: string; acknowledgedAt: string }>(`/communications/${broadcastId}/acknowledge`, {
      method: 'POST',
      body: {},
    }),
  uploadCommunicationDocument: async (broadcastId: string, file: File): Promise<CommunicationUploadItem> => {
    const res = await fetch(`/api/v1/communications/${broadcastId}/uploads`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': file.type || 'application/octet-stream',
        'X-Filename': encodeURIComponent(file.name),
      },
      body: file,
    });
    const json = (await res.json().catch(() => null)) as
      | { success: true; data: CommunicationUploadItem }
      | { success: false; error: { code: string; message: string } }
      | null;
    if (json && !json.success) {
      throw new ApiError(res.status, json.error.code, json.error.message);
    }
    if (!res.ok || !json?.success) {
      throw new ApiError(res.status, 'API_ERROR', 'Unable to upload document.');
    }
    return json.data;
  },
  downloadCommunicationUploadUrl: (uploadId: string) => `/api/v1/communications/uploads/${uploadId}`,
  retryCommunicationEmails: (broadcastId: string) =>
    request<{ sentCount: number; failedCount: number; unconfiguredCount: number }>(
      `/communications/${broadcastId}/retry-emails`,
      { method: 'POST', body: {} },
    ),
  updateMyProfile: (body: UpdateStudentProfileInput) =>
    request<MeProfileResponse>('/me/profile', { method: 'PATCH', body }),
  removeProfileAvatar: () => request<MeProfileResponse>('/me/profile/avatar', { method: 'DELETE' }),
  uploadProfileAvatar: async (file: File): Promise<MeProfileResponse> => {
    const res = await fetch('/api/v1/me/profile/avatar', {
      method: 'PUT',
      credentials: 'same-origin',
      headers: { 'Content-Type': file.type || 'application/octet-stream' },
      body: file,
    });
    const json = (await res.json().catch(() => null)) as
      | { success: true; data: MeProfileResponse }
      | { success: false; error: { code: string; message: string } }
      | null;
    if (json && !json.success) {
      throw new ApiError(res.status, json.error.code, json.error.message);
    }
    if (!res.ok || !json?.success) {
      throw new ApiError(res.status, 'API_ERROR', 'Unable to upload profile photograph.');
    }
    return json.data;
  },

  // Phase 03.4: Project Proposal & Management
  studentProject: (signal?: AbortSignal) => request<StudentProjectWorkspaceResponse>('/student/project', { signal }),
  studentTitleSimilarity: (title: string, signal?: AbortSignal) =>
    request<{ matches: SimilarityMatchItem[] }>(`/student/project/similarity?title=${encodeURIComponent(title)}`, {
      signal,
    }),
  studentSaveProjectDraft: (body: { revision?: number; proposal: Partial<ProposalContent> }) =>
    request<ProjectDetail>('/student/project/draft', { method: 'PUT', body }),
  studentSubmitProposal: (projectId: string, revision: number) =>
    request<{ projectId: string; versionId: string; versionNumber: number; state: string }>(
      `/student/project/${projectId}/submit`,
      { method: 'POST', body: { revision } },
    ),
  uploadProjectDocument: async (
    projectId: string,
    file: File,
    revision: number,
  ): Promise<{ id: string; filename: string; revision: number }> => {
    const res = await fetch(`/api/v1/projects/${projectId}/documents`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: {
        'Content-Type': file.type || 'application/octet-stream',
        'X-Filename': file.name,
        'X-Draft-Revision': String(revision),
      },
      body: file,
    });
    const json = (await res.json().catch(() => null)) as
      | { success: true; data: { id: string; filename: string; revision: number } }
      | { success: false; error: { code: string; message: string } }
      | null;
    if (json && !json.success) {
      throw new ApiError(res.status, json.error.code, json.error.message);
    }
    if (!res.ok || !json?.success) {
      throw new ApiError(res.status, 'API_ERROR', 'Unable to upload project document.');
    }
    return json.data;
  },
  detachProjectDocument: (projectId: string, docId: string, revision: number) =>
    request<{ removed: boolean; revision: number }>(`/projects/${projectId}/documents/${docId}`, {
      method: 'DELETE',
      body: { revision },
    }),
  studentSaveModificationDraft: (
    projectId: string,
    body: { reason: string; proposal: Partial<ProposalContent>; revision?: number },
  ) =>
    request<{ modificationId: string; revision: number; state: string }>(
      `/student/project/${projectId}/modifications/draft`,
      { method: 'PUT', body },
    ),
  studentSubmitModification: (projectId: string, modId: string, revision: number) =>
    request<{ modificationId: string; state: string; changedFields: string[] }>(
      `/student/project/${projectId}/modifications/${modId}/submit`,
      { method: 'POST', body: { revision } },
    ),
  mentorDashboard: (signal?: AbortSignal) => request<MentorDashboardResponse>('/mentor/dashboard', { signal }),
  mentorProjects: (params: URLSearchParams, signal?: AbortSignal) =>
    request<MentorProjectsResponse>(`/mentor/projects?${params.toString()}`, { signal }),
  mentorReviewProposal: (
    projectId: string,
    body: { versionId: string; decision: 'approved' | 'corrections' | 'rejected'; feedback?: string },
  ) =>
    request<{ projectId: string; versionId: string; decision: string; state: string }>(
      `/mentor/projects/${projectId}/review`,
      { method: 'POST', body },
    ),
  mentorReviewModification: (
    projectId: string,
    modId: string,
    body: { decision: 'approved' | 'corrections' | 'rejected'; feedback?: string },
  ) =>
    request<{ modificationId: string; decision: string; newVersionId: string | null }>(
      `/mentor/projects/${projectId}/modifications/${modId}/review`,
      { method: 'POST', body },
    ),
  adminProjectsMonitoring: (params: URLSearchParams, signal?: AbortSignal) =>
    request<AdminProjectsMonitoringResponse>(`/admin/projects?${params.toString()}`, { signal }),
  taskProjects: (signal?: AbortSignal) => request<TaskProjectSummary[]>('/tasks', { signal }),
  taskWorkspace: (projectId: string, signal?: AbortSignal) =>
    request<TaskWorkspace>(`/tasks/${projectId}`, { signal }),
  taskAction: (projectId: string, body: Record<string, unknown>) =>
    request<Record<string, unknown> | null>(`/tasks/${projectId}/actions`, { method: 'POST', body }),
  adminTasksMonitoring: (params: URLSearchParams, signal?: AbortSignal) =>
    request<AdminTasksMonitoringResponse>(`/admin/tasks?${params.toString()}`, { signal }),
  evidenceList: (params: URLSearchParams, signal?: AbortSignal) =>
    request<EvidenceListResponse>(`/evidence?${params.toString()}`, { signal }),
  evidenceDetail: (evidenceId: string, signal?: AbortSignal) =>
    request<EvidenceItem>(`/evidence/${evidenceId}`, { signal }),
  evidenceCreate: (taskId: string, body: Record<string, unknown>) =>
    request<{ id: string; revision: number }>(`/tasks/${taskId}/evidence`, { method: 'POST', body }),
  evidenceSaveDraft: (evidenceId: string, body: Record<string, unknown>) =>
    request<{ id: string; revision: number }>(`/evidence/${evidenceId}/draft`, { method: 'PUT', body }),
  evidenceUploadFile: async (evidenceId: string, revision: number, file: File) => {
    const res = await fetch(`/api/v1/evidence/${evidenceId}/files`, {
      method: 'PUT',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-Draft-Revision': String(revision),
        'X-Document-Name': encodeURIComponent(file.name),
      },
      body: await file.arrayBuffer(),
    });
    const json = await res.json();
    if (!res.ok || !json.success) {
      throw new ApiError(res.status, json?.error?.code ?? 'UPLOAD_FAILED', json?.error?.message ?? 'Upload failed.');
    }
    return json.data as { fileId: string; revision: number; filename: string };
  },
  evidenceDeleteDraftFile: (evidenceId: string, fileId: string, revision: number) =>
    request<{ revision: number }>(`/evidence/${evidenceId}/files/${fileId}?revision=${revision}`, {
      method: 'DELETE',
    }),
  evidenceSubmit: (evidenceId: string, body: Record<string, unknown>) =>
    request<{ id: string; versionId: string; number: number; revision: number; state: string }>(
      `/evidence/${evidenceId}/submit`,
      { method: 'POST', body },
    ),
  evidenceReview: (evidenceId: string, body: Record<string, unknown>) =>
    request<{ id: string; versionId: string; decision: string; revision: number }>(
      `/evidence/${evidenceId}/review`,
      { method: 'POST', body },
    ),
  evidenceFileUrl: (evidenceId: string, fileId: string, preview = false) =>
    `/api/v1/evidence/${evidenceId}/files/${fileId}${preview ? '?preview=true' : ''}`,
  adminEvidenceMonitoring: (params: URLSearchParams, signal?: AbortSignal) =>
    request<AdminEvidenceMonitoringResponse>(`/admin/evidence?${params.toString()}`, { signal }),
  milestoneProjects: (signal?: AbortSignal) => request<MilestoneProjectSummary[]>('/milestones', { signal }),
  milestoneWorkspace: (projectId: string, signal?: AbortSignal) =>
    request<MilestoneWorkspace>(`/milestones/${projectId}`, { signal }),
  milestoneAction: (projectId: string, body: Record<string, unknown>) =>
    request<Record<string, unknown> | null>(`/milestones/${projectId}/actions`, { method: 'POST', body }),
  adminMilestonesMonitoring: (params: URLSearchParams, signal?: AbortSignal) =>
    request<AdminMilestonesMonitoringResponse>(`/admin/milestones?${params.toString()}`, { signal }),
  meetingsWorkspace: (params?: URLSearchParams, signal?: AbortSignal) =>
    request<MeetingsWorkspace>(`/meetings${params?.toString() ? `?${params.toString()}` : ''}`, { signal }),
  meetingAction: (body: Record<string, unknown>) =>
    request<Record<string, unknown> | null>('/meetings/actions', { method: 'POST', body }),
  meetingUploadAttachment: async (meetingId: string, file: File) => {
    const res = await fetch(`/api/v1/meetings/${meetingId}/attachments`, {
      method: 'PUT',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-Document-Name': encodeURIComponent(file.name),
      },
      body: await file.arrayBuffer(),
    });
    const json = await res.json();
    if (!res.ok || !json.success) {
      throw new ApiError(res.status, json?.error?.code ?? 'UPLOAD_FAILED', json?.error?.message ?? 'Upload failed.');
    }
    return json.data as { id: string; originalName: string; mimeType: string; sizeBytes: number; createdAt: string };
  },
  meetingAttachmentUrl: (meetingId: string, attachmentId: string, preview = false) =>
    `/api/v1/meetings/${meetingId}/attachments/${attachmentId}${preview ? '?preview=true' : ''}`,
  adminMeetingsMonitoring: (params: URLSearchParams, signal?: AbortSignal) =>
    request<AdminMeetingsMonitoringResponse>(`/admin/meetings?${params.toString()}`, { signal }),
  progressWorkspace: (params?: URLSearchParams, signal?: AbortSignal) =>
    request<ProgressWorkspace>(`/progress${params?.toString() ? `?${params.toString()}` : ''}`, { signal }),
  progressMemberDetail: (teamId: string, studentId: string, signal?: AbortSignal) =>
    request<{
      studentId: string;
      name: string;
      progress: AuthoritativeProgressResult;
      tasks: ProgressTaskDetailRow[];
      history: ProgressSnapshotItem[];
    }>(`/progress/teams/${teamId}/students/${studentId}`, { signal }),
  otherTeamsProgress: (signal?: AbortSignal) =>
    request<OtherTeamProgressItem[]>('/progress/other-teams', { signal }),
  adminProgressMonitoring: (params: URLSearchParams, signal?: AbortSignal) =>
    request<AdminProgressMonitoringResponse>(`/admin/progress?${params.toString()}`, { signal }),

  listFinalSubmissions: (signal?: AbortSignal) =>
    request<FinalSubmissionProjectSummary[]>('/final-submissions', { signal }),
  getFinalSubmissionWorkspace: (projectId: string, signal?: AbortSignal) =>
    request<FinalSubmissionWorkspace>(`/final-submissions/${projectId}`, { signal }),
  saveFinalSubmissionDraft: (
    projectId: string,
    body: { revision: number; summary: string; repositoryUrl: string; demoUrl: string; videoUrl: string },
  ) =>
    request<FinalSubmissionWorkspace>(`/final-submissions/${projectId}/draft`, {
      method: 'PUT',
      body,
    }),
  uploadFinalSubmissionFile: async (projectId: string, file: File, requirementId?: string | null) => {
    const res = await fetch(`/api/v1/final-submissions/${projectId}/files`, {
      method: 'PUT',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/octet-stream',
        'X-Document-Name': encodeURIComponent(file.name),
        ...(requirementId ? { 'X-Requirement-Id': requirementId } : {}),
      },
      body: await file.arrayBuffer(),
    });
    const payload = await res.json().catch(() => null);
    if (!res.ok || !payload?.success) {
      throw new Error(payload?.error?.message ?? 'Unable to upload file.');
    }
    return payload.data as FinalSubmissionWorkspace;
  },
  removeFinalSubmissionFile: (projectId: string, fileId: string) =>
    request<FinalSubmissionWorkspace>(`/final-submissions/${projectId}/files/${fileId}`, {
      method: 'DELETE',
    }),
  finalSubmissionFileUrl: (projectId: string, fileId: string, preview = false) =>
    `/api/v1/final-submissions/${projectId}/files/${fileId}${preview ? '?preview=true' : ''}`,
  submitFinalSubmission: (projectId: string, revision?: number) =>
    request<FinalSubmissionWorkspace>(`/final-submissions/${projectId}/submit`, {
      method: 'POST',
      body: revision !== undefined ? { revision } : {},
    }),
  reviewFinalSubmission: (
    projectId: string,
    body: { versionId: string; decision: 'approved' | 'corrections'; feedback?: string },
  ) =>
    request<FinalSubmissionWorkspace>(`/final-submissions/${projectId}/review`, {
      method: 'POST',
      body,
    }),
  addFinalSubmissionRequirement: (
    projectId: string,
    body: { name: string; instructions?: string; isRequired?: boolean; acceptedFormats?: string[] },
  ) =>
    request<FinalSubmissionWorkspace>(`/final-submissions/${projectId}/requirements`, {
      method: 'POST',
      body,
    }),
  updateFinalSubmissionRequirement: (
    projectId: string,
    requirementId: string,
    body: { name?: string; instructions?: string; isRequired?: boolean; retire?: boolean },
  ) =>
    request<FinalSubmissionWorkspace>(`/final-submissions/${projectId}/requirements/${requirementId}`, {
      method: 'PATCH',
      body,
    }),
  mentorFinalSubmissionsQueue: (params?: URLSearchParams, signal?: AbortSignal) =>
    request<MentorFinalSubmissionsQueueResponse>(
      `/mentor/final-submissions${params?.toString() ? `?${params.toString()}` : ''}`,
      { signal },
    ),
  adminFinalSubmissionsMonitoring: (params: URLSearchParams, signal?: AbortSignal) =>
    request<AdminFinalSubmissionsMonitoringResponse>(`/admin/final-submissions?${params.toString()}`, { signal }),
  getMentorProfile: (signal?: AbortSignal) => request<MentorProfileResponse>('/mentor/profile', { signal }),
  updateMentorProfile: (body: Record<string, unknown>) =>
    request<MentorProfileResponse>('/mentor/profile', { method: 'PATCH', body }),
  uploadMentorAvatar: async (file: File) => {
    const res = await fetch('/api/v1/mentor/profile/avatar', {
      method: 'PUT',
      credentials: 'include',
      headers: { 'Content-Type': file.type },
      body: await file.arrayBuffer(),
    });
    const json = (await res.json().catch(() => null)) as
      | { success: true; data: MentorProfileResponse }
      | { success: false; error: { code: string; message: string } }
      | null;
    if (json && !json.success) {
      throw new ApiError(res.status, json.error.code, json.error.message);
    }
    if (!res.ok || !json?.success) {
      throw new ApiError(res.status, 'API_ERROR', 'Unable to upload profile photo.');
    }
    return json.data;
  },
  removeMentorAvatar: () => request<MentorProfileResponse>('/mentor/profile/avatar', { method: 'DELETE' }),
  getAssignedMentorProfile: (signal?: AbortSignal) =>
    request<AssignedMentorPublicProfile>('/student/team/mentor/profile', { signal }),
  getMentorTeamMonitoring: (teamId: string, signal?: AbortSignal) =>
    request<MentorTeamMonitoringDetail>(`/mentor/teams/${teamId}/monitoring`, { signal }),
  mentorReportUrl: (
    type: 'student' | 'team' | 'attendance' | 'project',
    teamId: string,
    format: 'pdf' | 'xlsx',
    studentId?: string,
  ) => {
    if (type === 'student' && studentId) {
      return `/api/v1/mentor/reports/student/${teamId}/${studentId}?format=${format}`;
    }
    if (type === 'attendance') {
      return `/api/v1/mentor/reports/attendance/${teamId}?format=${format}${studentId ? `&studentId=${studentId}` : ''}`;
    }
    return `/api/v1/mentor/reports/${type}/${teamId}?format=${format}`;
  },
  // Phase 05 Admin Governance, Operations & Reports
  getClassifications: (signal?: AbortSignal) =>
    request<AcademicClassificationsResponse>('/academics/classifications', { signal }),
  adminCreateDepartment: (body: { code?: string; name: string }) =>
    request('/admin/classifications/departments', { method: 'POST', body }),
  adminUpdateDepartment: (id: string, body: { name?: string; isActive?: boolean }) =>
    request(`/admin/classifications/departments/${id}`, { method: 'PATCH', body }),
  adminCreateBatch: (body: { code: string; label?: string }) =>
    request('/admin/classifications/batches', { method: 'POST', body }),
  adminUpdateBatch: (id: string, body: { label?: string; isActive?: boolean }) =>
    request(`/admin/classifications/batches/${id}`, { method: 'PATCH', body }),
  adminCreateSemester: (body: { code?: string; label: string; departmentCode?: string | null }) =>
    request('/admin/classifications/semesters', { method: 'POST', body }),
  adminUpdateSemester: (id: string, body: { label?: string; isActive?: boolean }) =>
    request(`/admin/classifications/semesters/${id}`, { method: 'PATCH', body }),
  adminSessionsList: (params?: URLSearchParams, signal?: AbortSignal) =>
    request<AdminAcademicSessionItem[]>(
      `/admin/academic-sessions${params?.toString() ? `?${params.toString()}` : ''}`,
      { signal },
    ),
  adminCreateSession: (body: Record<string, unknown>) =>
    request<{ id: string; code: string; label: string; state: string }>('/admin/academic-sessions', { method: 'POST', body }),
  adminUpdateSession: (id: string, body: Record<string, unknown>) =>
    request(`/admin/academic-sessions/${id}`, { method: 'PATCH', body }),
  adminActivateSession: (id: string) =>
    request(`/admin/academic-sessions/${id}/activate`, { method: 'POST', body: {} }),
  adminEligibilityPreview: (id: string, body: Record<string, unknown>) =>
    request<EligibilityPreviewResponse>(`/admin/academic-sessions/${id}/eligibility-preview`, { method: 'POST', body }),
  adminClosurePreview: (id: string, signal?: AbortSignal) =>
    request<SessionClosurePreviewResponse>(`/admin/academic-sessions/${id}/closure-preview`, { signal }),
  adminArchiveSession: (id: string, reason: string) =>
    request(`/admin/academic-sessions/${id}/archive`, { method: 'POST', body: { reason } }),
  adminResetUserPassword: (userId: string) =>
    request<{ user: unknown; temporaryPassword: string; temporaryUntil: string }>(`/admin/users/${userId}/reset-password`, { method: 'POST', body: {} }),
  adminRevealTempCredential: (userId: string, adminPassword: string) =>
    request<{ temporaryPassword: string; temporaryUntil: string | null; status: string }>(
      `/admin/users/${userId}/temp-credential/reveal`,
      { method: 'POST', body: { adminPassword } },
    ),
  adminUpdateUserOfficial: (userId: string, body: { fullName?: string; department?: string | null }) =>
    request(`/admin/users/${userId}/official`, { method: 'PATCH', body }),
  adminMentorImportTemplateUrl: '/api/v1/admin/mentor-import/template',
  adminPreviewMentorImport: (csv: string) =>
    request<Array<{ line: number; data: Record<string, string>; errors: string[] }>>('/admin/mentor-import/preview', { method: 'POST', body: { csv } }),
  adminCommitMentorImport: (csv: string) =>
    request<ImportResult>('/admin/mentor-import/commit', { method: 'POST', body: { csv } }),
  adminCreateTeam: (body: { sessionId: string; mentorId: string; name: string; studentIds: string[] }) =>
    request('/admin/teams', { method: 'POST', body }),
  adminReassignMentor: (teamId: string, body: { mentorId: string; reason: string }) =>
    request(`/admin/teams/${teamId}/mentor`, { method: 'POST', body }),
  adminTeamMentorHistory: (teamId: string, signal?: AbortSignal) =>
    request<Array<{ id: string; previousMentorName: string | null; newMentorName: string; assignedByName: string; reason: string; createdAt: string }>>(
      `/admin/teams/${teamId}/mentor-history`,
      { signal },
    ),
  adminMentorWorkload: (params?: URLSearchParams, signal?: AbortSignal) =>
    request<AdminMentorWorkloadItem[]>(
      `/admin/mentors/workload${params?.toString() ? `?${params.toString()}` : ''}`,
      { signal },
    ),
  adminDashboard: (params?: URLSearchParams, signal?: AbortSignal) =>
    request<AdminDashboardResponse>(
      `/admin/dashboard${params?.toString() ? `?${params.toString()}` : ''}`,
      { signal },
    ),
  adminAuditLogs: (params?: URLSearchParams, signal?: AbortSignal) =>
    request<AdminAuditLogsResponse>(
      `/admin/audit/logs${params?.toString() ? `?${params.toString()}` : ''}`,
      { signal },
    ),
  adminAuditExportUrl: (params: URLSearchParams, format: 'pdf' | 'xlsx') => {
    const p = new URLSearchParams(params);
    p.set('format', format);
    return `/api/v1/admin/audit/export?${p.toString()}`;
  },
  adminReportUrl: (
    type: 'institutional' | 'mentor-workload' | 'student' | 'team' | 'attendance' | 'project',
    format: 'pdf' | 'xlsx',
    opts: { sessionId?: string; department?: string; batch?: string; teamId?: string; studentId?: string } = {},
  ) => {
    const q = new URLSearchParams({ format });
    if (opts.sessionId) q.set('sessionId', opts.sessionId);
    if (opts.department) q.set('department', opts.department);
    if (opts.batch) q.set('batch', opts.batch);
    if (type === 'institutional' || type === 'mentor-workload') {
      return `/api/v1/admin/reports/${type}?${q.toString()}`;
    }
    if (type === 'student' && opts.teamId && opts.studentId) {
      return `/api/v1/admin/reports/student/${opts.teamId}/${opts.studentId}?format=${format}`;
    }
    if (type === 'attendance' && opts.teamId) {
      return `/api/v1/admin/reports/attendance/${opts.teamId}?format=${format}${opts.studentId ? `&studentId=${opts.studentId}` : ''}`;
    }
    return `/api/v1/admin/reports/${type}/${opts.teamId ?? ''}?format=${format}`;
  },
};
