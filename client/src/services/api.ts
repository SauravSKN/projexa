import { ApiError, createApi } from '../../../packages/api-client';
import type {
  AcademicSessionOption,
  AdminAuditHistoryResponse,
  AdminTeamsMonitoringResponse,
  AuditEvent,
  DirectoryListResponse,
  DirectoryStudentItem,
  HealthResponse,
  ImportResult,
  ImportRow,
  LeadershipWillingness,
  MeProfileResponse,
  MentorTeamDetail,
  NewAccountInput,
  NotificationsResponse,
  Profile,
  ProvisionedAccount,
  StudentDashboardResponse,
  StudentTeamWorkspaceResponse,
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
};
