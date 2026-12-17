import { ApiError, createApi } from '../../../packages/api-client';
import type { HealthResponse, Profile } from '../../../packages/contracts';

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
};
