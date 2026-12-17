import { ApiError, createApi } from '../../../packages/api-client';
import type {
  AcademicSessionOption,
  AuditEvent,
  HealthResponse,
  ImportResult,
  ImportRow,
  MeProfileResponse,
  NewAccountInput,
  Profile,
  ProvisionedAccount,
  StudentDashboardResponse,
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

  studentDashboard: (signal?: AbortSignal) => request<StudentDashboardResponse>('/student/dashboard', { signal }),
  getMyProfile: (signal?: AbortSignal) => request<MeProfileResponse>('/me/profile', { signal }),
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
